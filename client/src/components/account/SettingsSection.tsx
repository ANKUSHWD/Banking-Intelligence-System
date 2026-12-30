import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronsUpDown,
  Download,
  Globe,
  History,
  Loader2,
  Palette,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ResponseLanguagePreference, useAccount } from '../../contexts/AccountContext.js';
import { useAppearance } from '../../contexts/AppearanceContext.js';
import { useTranslation } from '../../lib/i18n.js';
import {
  ACCENT_OPTIONS,
  AccentPreset,
  ColorModePreference,
  HighContrastPreference,
  normalizeHexColor,
} from '../../lib/appearance.js';

const HIGH_CONTRAST_OPTIONS: Array<{ value: HighContrastPreference; labelKey: 'system' | 'on' | 'off' }> = [
  { value: 'system', labelKey: 'system' },
  { value: 'on', labelKey: 'on' },
  { value: 'off', labelKey: 'off' },
];

interface VerticalSlideOption<T extends string> {
  value: T;
  label: string;
  secondaryLabel?: string;
  swatchColor?: string;
  isCustomSwatch?: boolean;
}

interface VerticalSlideSelectProps<T extends string> {
  label: string;
  value: T;
  options: VerticalSlideOption<T>[];
  onChange: (next: T) => void;
}

function VerticalSlideSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: VerticalSlideSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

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

  const activeIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value)
  );
  const activeOption = options[activeIndex] || options[0];

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = options[(activeIndex + 1) % options.length];
      if (next) onChange(next.value);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = options[(activeIndex - 1 + options.length) % options.length];
      if (prev) onChange(prev.value);
    }
  };

  const renderSwatch = (opt: VerticalSlideOption<T>) => {
    if (!opt.swatchColor && !opt.isCustomSwatch) return null;
    return (
      <span
        aria-hidden="true"
        className="w-3.5 h-3.5 rounded-full border border-black/15 dark:border-white/20 flex-shrink-0"
        style={
          opt.isCustomSwatch
            ? {
                background:
                  opt.swatchColor ||
                  'conic-gradient(from 0deg, #ef4444, #f59e0b, #10b981, #0284c7, #8b5cf6, #ef4444)',
              }
            : { backgroundColor: opt.swatchColor }
        }
      />
    );
  };

  return (
    <div ref={containerRef} className="relative w-full sm:w-56">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className="w-full flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:border-sky-500/60 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors cursor-pointer shadow-sm"
      >
        <span className="flex items-center gap-2 min-w-0">
          {renderSwatch(activeOption)}
          <span className="truncate">{activeOption.label}</span>
          {activeOption.secondaryLabel && (
            <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
              {activeOption.secondaryLabel}
            </span>
          )}
        </span>
        <ChevronsUpDown
          className={`w-4 h-4 text-slate-400 flex-shrink-0 transition-transform duration-200 ${
            open ? 'text-sky-500 scale-110' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {/* Vertical sliding menu */}
      <div
        id={listboxId}
        role="listbox"
        aria-label={label}
        aria-hidden={!open}
        className={`absolute right-0 top-full mt-1.5 w-full z-30 grid transition-all duration-200 ease-out origin-top ${
          open
            ? 'grid-rows-[1fr] opacity-100 translate-y-0 pointer-events-auto'
            : 'grid-rows-[0fr] opacity-0 -translate-y-1 pointer-events-none'
        }`}
      >
        <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl">
          <div className="p-1 max-h-60 overflow-y-auto space-y-0.5">
            {options.map((opt) => {
              const selected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  tabIndex={open ? 0 : -1}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs text-left transition-colors cursor-pointer ${
                    selected
                      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 font-semibold'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {renderSwatch(opt)}
                    <span className="truncate">{opt.label}</span>
                    {opt.secondaryLabel && (
                      <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        {opt.secondaryLabel}
                      </span>
                    )}
                  </span>
                  {selected && <Check className="w-3.5 h-3.5 text-sky-500 flex-shrink-0" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

const ColorModeTilePreview: React.FC<{ variant: ColorModePreference }> = ({ variant }) => {
  const isSystem = variant === 'system';
  const isLight = variant === 'light';

  const frameClass = isSystem
    ? 'bg-black border-zinc-700'
    : isLight
    ? 'bg-white border-neutral-200'
    : 'bg-[#0a0a0a] border-neutral-700';

  const barStrong = isSystem ? 'bg-zinc-700' : isLight ? 'bg-neutral-300' : 'bg-neutral-700';
  const barMuted = isSystem ? 'bg-zinc-800' : isLight ? 'bg-neutral-200' : 'bg-neutral-800';
  const pillAccent = isSystem ? 'bg-zinc-600' : isLight ? 'bg-sky-500' : 'bg-sky-400';

  return (
    <div
      aria-hidden="true"
      className={`w-16 h-16 rounded-xl border p-2 flex flex-col justify-between overflow-hidden shadow-inner ${frameClass}`}
    >
      {/* Top skeleton bar */}
      <div className="flex items-center justify-between gap-1">
        <span className={`h-1.5 w-7 rounded-full ${barStrong}`} />
        <span className={`h-2 w-2 rounded-full ${pillAccent}`} />
      </div>

      {/* Middle loading tile rows */}
      <div className="space-y-1">
        <div className={`h-1.5 w-full rounded-full ${barMuted}`} />
        <div className={`h-1.5 w-4/5 rounded-full ${barStrong}`} />
      </div>

      {/* Bottom skeleton tile */}
      <div className={`h-3.5 w-full rounded-md ${barMuted} flex items-center px-1 gap-1`}>
        <span className={`h-1.5 w-1.5 rounded-full ${pillAccent}`} />
        <span className={`h-1 w-6 rounded-full ${barStrong}`} />
      </div>
    </div>
  );
};

export const SettingsSection: React.FC = () => {
  const { settings, updateSettings, exportData, deleteAllChats } = useAccount();
  const { t, lang } = useTranslation();
  const {
    colorMode,
    resolvedColorMode,
    highContrast,
    resolvedHighContrast,
    accentPreset,
    customAccentHex,
    setColorMode,
    setHighContrast,
    setAccentPreset,
    setCustomAccentHex,
  } = useAppearance();

  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [hexDraft, setHexDraft] = useState(customAccentHex);
  const customSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setHexDraft(customAccentHex);
  }, [customAccentHex]);

  useEffect(() => {
    return () => {
      if (customSaveTimerRef.current !== null) {
        window.clearTimeout(customSaveTimerRef.current);
      }
    };
  }, []);

  const applySetting = async (
    key: string,
    patch: Parameters<typeof updateSettings>[0],
    successMessage: string
  ) => {
    setFeedback(null);
    setSavingKey(key);
    try {
      await updateSettings(patch);
      setFeedback({ type: 'success', text: successMessage });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save setting.' });
    } finally {
      setSavingKey(null);
    }
  };

  const handleExportChats = async () => {
    setFeedback(null);
    setExporting(true);
    try {
      await exportData('chats');
      setFeedback({ type: 'success', text: 'Conversations exported as JSON.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to export conversations.' });
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAllChats = async () => {
    setFeedback(null);
    setDeletingAll(true);
    try {
      const count = await deleteAllChats();
      setConfirmDeleteAll(false);
      setFeedback({
        type: 'success',
        text: count > 0 ? `Deleted ${count} saved conversation${count === 1 ? '' : 's'}.` : 'No saved conversations to delete.',
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not delete conversations.' });
    } finally {
      setDeletingAll(false);
    }
  };

  const languageOptions: Array<{ value: ResponseLanguagePreference; label: string; hint: string }> = [
    {
      value: 'auto',
      label: t.account.settings.languageOptions.autoLabel,
      hint: t.account.settings.languageOptions.autoHint,
    },
    {
      value: 'English',
      label: t.account.settings.languageOptions.englishLabel,
      hint: t.account.settings.languageOptions.englishHint,
    },
    {
      value: 'Hindi',
      label: t.account.settings.languageOptions.hindiLabel,
      hint: t.account.settings.languageOptions.hindiHint,
    },
    {
      value: 'Hinglish',
      label: t.account.settings.languageOptions.hinglishLabel,
      hint: t.account.settings.languageOptions.hinglishHint,
    },
  ];

  const colorModeCards: Array<{ value: ColorModePreference; hoverName: string }> = [
    {
      value: 'system',
      hoverName: `${t.account.settings.colorModes.system} (${
        resolvedColorMode === 'dark' ? t.account.settings.colorModes.dark : t.account.settings.colorModes.light
      })`,
    },
    { value: 'light', hoverName: t.account.settings.colorModes.light },
    { value: 'dark', hoverName: t.account.settings.colorModes.dark },
  ];

  const contrastLabel = (k: 'system' | 'on' | 'off') =>
    lang === 'Hindi'
      ? k === 'system'
        ? 'सिस्टम'
        : k === 'on'
        ? 'चालू'
        : 'बंद'
      : k === 'system'
      ? 'System'
      : k === 'on'
      ? 'On'
      : 'Off';

  const highContrastSelectOptions: VerticalSlideOption<HighContrastPreference>[] = HIGH_CONTRAST_OPTIONS.map(
    (opt) => ({
      value: opt.value,
      label: contrastLabel(opt.labelKey),
      secondaryLabel: opt.value === 'system' ? `(${contrastLabel(resolvedHighContrast ? 'on' : 'off')})` : undefined,
    })
  );

  const accentSelectOptions: VerticalSlideOption<AccentPreset>[] = ACCENT_OPTIONS.map((opt) => ({
    value: opt.value,
    label: opt.label,
    swatchColor: opt.value === 'custom' ? customAccentHex : opt.hex,
    isCustomSwatch: opt.value === 'custom',
  }));

  const scheduleCustomAccentSave = (hex: string) => {
    if (customSaveTimerRef.current !== null) {
      window.clearTimeout(customSaveTimerRef.current);
    }
    customSaveTimerRef.current = window.setTimeout(() => {
      void applySetting(
        'accent',
        { accent_preset: 'custom', custom_accent_hex: hex },
        `Custom accent updated to ${hex}.`
      );
    }, 350);
  };

  const handleHexInputChange = (raw: string) => {
    setHexDraft(raw);
    const normalized = normalizeHexColor(raw);
    if (normalized) {
      setCustomAccentHex(normalized);
      scheduleCustomAccentSave(normalized);
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`p-3.5 rounded-2xl text-xs flex items-center gap-2 border ${
            feedback.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
              : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Language */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-sm">
        <div className="flex items-center gap-2.5">
          <Globe className="w-5 h-5 text-sky-600 dark:text-sky-400 flex-shrink-0" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white">{t.account.settings.languageHeading}</h2>
        </div>

        <div className="flex flex-col gap-2.5">
          {languageOptions.map((opt) => {
            const active = (settings.default_response_language || 'auto') === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={savingKey === 'lang'}
                onClick={() =>
                  void applySetting(
                    'lang',
                    { default_response_language: opt.value },
                    `${t.account.settings.languageHeading}: ${opt.label}`
                  )
                }
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'border-sky-500 bg-sky-500/10 ring-1 ring-sky-500/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">{opt.label}</span>
                  {savingKey === 'lang' && active && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{opt.hint}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Appearance */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
        <div className="flex items-start gap-2.5">
          <Palette className="w-5 h-5 text-sky-600 dark:text-sky-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">{t.account.settings.appearanceHeading}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t.account.settings.appearanceSub}
            </p>
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {/* 1. Color mode */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 py-4 first:pt-1">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">{t.account.settings.colorMode}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.account.settings.colorModeSub}
              </p>
            </div>

            <div role="radiogroup" aria-label="Color mode" className="flex items-center gap-3 flex-shrink-0">
              {colorModeCards.map((card) => {
                const selected = colorMode === card.value;
                return (
                  <button
                    key={card.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={card.hoverName}
                    title={card.hoverName}
                    onClick={() => {
                      setColorMode(card.value);
                      void applySetting(
                        'color_mode',
                        { color_mode: card.value },
                        `Color mode set to ${card.hoverName}.`
                      );
                    }}
                    className={`group relative rounded-xl transition-all cursor-pointer focus:outline-none ${
                      selected
                        ? 'ring-2 ring-sky-500 ring-offset-2 ring-offset-white dark:ring-offset-slate-900'
                        : 'opacity-90 hover:opacity-100 hover:scale-[1.03]'
                    }`}
                  >
                    {/* Hover / focus name tooltip */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-slate-900 dark:bg-slate-800 border border-slate-700 px-2.5 py-1 text-[11px] font-semibold text-white shadow-lg opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-visible:opacity-100 group-focus-visible:translate-y-0 transition-all duration-150 z-20"
                    >
                      {card.hoverName}
                    </span>

                    <ColorModeTilePreview variant={card.value} />

                    {selected && (
                      <span
                        aria-hidden="true"
                        className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-sky-500 text-white flex items-center justify-center shadow"
                      >
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. High Contrast Mode */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 py-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">{t.account.settings.highContrast}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.account.settings.highContrastSub}
              </p>
            </div>

            <div className="w-full sm:w-auto flex-shrink-0">
              <VerticalSlideSelect
                label={t.account.settings.highContrast}
                value={highContrast}
                options={highContrastSelectOptions}
                onChange={(next) => {
                  setHighContrast(next);
                  void applySetting(
                    'high_contrast_mode',
                    { high_contrast_mode: next },
                    `${t.account.settings.highContrast}: ${contrastLabel(next)}`
                  );
                }}
              />
            </div>
          </div>

          {/* 3. Accent */}
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 py-4 last:pb-1">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">{t.account.settings.accent}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.account.settings.accentSub}
              </p>
            </div>

            <div className="w-full sm:w-auto flex flex-col items-start sm:items-end gap-2.5 flex-shrink-0">
              <VerticalSlideSelect
                label={t.account.settings.accent}
                value={accentPreset}
                options={accentSelectOptions}
                onChange={(next) => {
                  setAccentPreset(next);
                  const found = ACCENT_OPTIONS.find((o) => o.value === next);
                  const patch =
                    next === 'custom'
                      ? { accent_preset: next, custom_accent_hex: customAccentHex }
                      : { accent_preset: next };
                  void applySetting(
                    'accent',
                    patch,
                    `Accent color set to ${found?.label || next}.`
                  );
                }}
              />

              {accentPreset === 'custom' && (
                <div className="flex items-center gap-2 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                  <input
                    type="color"
                    aria-label="Pick custom accent color"
                    value={customAccentHex}
                    onChange={(e) => {
                      const nextHex = normalizeHexColor(e.target.value) || e.target.value;
                      setCustomAccentHex(nextHex);
                      scheduleCustomAccentSave(nextHex);
                    }}
                    className="w-7 h-7 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent cursor-pointer p-0"
                  />
                  <input
                    type="text"
                    aria-label="Custom accent hex code"
                    value={hexDraft}
                    onChange={(e) => handleHexInputChange(e.target.value)}
                    placeholder="#e11d48"
                    maxLength={7}
                    className="w-24 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-800 dark:text-slate-100 focus:border-sky-500"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Chat Preferences */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">{t.account.settings.chatPreferences}</h2>

        <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-start gap-3">
            <History className="w-5 h-5 text-sky-600 dark:text-sky-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">{t.account.settings.saveChatHistory}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.account.settings.saveChatHistorySub}
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.save_chat_history}
            aria-label={t.account.settings.saveChatHistory}
            disabled={savingKey === 'history'}
            onClick={() =>
              void applySetting(
                'history',
                { save_chat_history: !settings.save_chat_history },
                !settings.save_chat_history
                  ? `${t.account.settings.saveChatHistory} ✓`
                  : t.chat.historyPaused
              )
            }
            className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
              settings.save_chat_history ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                settings.save_chat_history ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 py-2">
          <div className="flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-sky-600 dark:text-sky-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">{t.account.settings.autoTitle}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.account.settings.autoTitleSub}
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.auto_generate_titles}
            aria-label={t.account.settings.autoTitle}
            disabled={savingKey === 'titles'}
            onClick={() =>
              void applySetting(
                'titles',
                { auto_generate_titles: !settings.auto_generate_titles },
                `${t.account.settings.autoTitle}`
              )
            }
            className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
              settings.auto_generate_titles ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                settings.auto_generate_titles ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </section>

      {/* Data Export */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">{t.account.settings.dataExport}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t.account.settings.dataExportSub}
          </p>
        </div>

        <div className="flex flex-col items-start gap-3">
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportChats}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer disabled:opacity-60"
          >
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5 text-sky-500" />}
            <span>{exporting ? t.account.settings.exporting : t.account.settings.exportAllJson}</span>
          </button>

          {!confirmDeleteAll ? (
            <button
              type="button"
              onClick={() => setConfirmDeleteAll(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-xs font-semibold text-rose-600 dark:text-rose-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t.account.settings.deleteAllChats}</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30">
              <span className="text-xs font-medium text-rose-700 dark:text-rose-300">
                {t.account.settings.deleteConfirmPrompt}
              </span>
              <button
                type="button"
                disabled={deletingAll}
                onClick={handleDeleteAllChats}
                className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {deletingAll ? t.account.settings.deleting : t.account.settings.confirmDelete}
              </button>
              <button
                type="button"
                disabled={deletingAll}
                onClick={() => setConfirmDeleteAll(false)}
                className="px-3 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                {t.common.cancel}
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
