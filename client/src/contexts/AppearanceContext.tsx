import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  AccentPreset,
  AppearanceState,
  ColorModePreference,
  HighContrastPreference,
  applyAppearance,
  getActiveAccentHex,
  loadAppearance,
  normalizeHexColor,
  resolveColorMode,
  resolveHighContrast,
  saveAppearance,
} from '../lib/appearance.js';

interface AppearanceContextValue extends AppearanceState {
  resolvedColorMode: 'light' | 'dark';
  resolvedHighContrast: boolean;
  activeAccentHex: string;
  setColorMode: (mode: ColorModePreference) => void;
  toggleColorMode: () => void;
  setHighContrast: (mode: HighContrastPreference) => void;
  setAccentPreset: (preset: AccentPreset) => void;
  setCustomAccentHex: (hex: string) => void;
  hydrateAppearance: (partial: Partial<AppearanceState>) => void;
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

export const AppearanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<AppearanceState>(() => loadAppearance());
  const [, setSystemMediaNonce] = useState(0);

  // Re-apply and persist whenever appearance state changes
  useEffect(() => {
    applyAppearance(state);
    saveAppearance(state);
  }, [state]);

  // Follow OS color-scheme & prefers-contrast changes live when set to 'system'
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const colorMql = window.matchMedia('(prefers-color-scheme: dark)');
    const contrastMql = window.matchMedia('(prefers-contrast: more)');

    const handleChange = () => {
      applyAppearance(state);
      setSystemMediaNonce((n) => n + 1);
    };

    colorMql.addEventListener('change', handleChange);
    contrastMql.addEventListener('change', handleChange);
    return () => {
      colorMql.removeEventListener('change', handleChange);
      contrastMql.removeEventListener('change', handleChange);
    };
  }, [state]);

  // Keep multiple open tabs synchronized
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === 'bankiq-theme' ||
        e.key === 'bankiq-high-contrast' ||
        e.key === 'bankiq-accent'
      ) {
        setState(loadAppearance());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setColorMode = useCallback((colorMode: ColorModePreference) => {
    setState((prev) => ({ ...prev, colorMode }));
  }, []);

  const toggleColorMode = useCallback(() => {
    setState((prev) => {
      const currentResolved = resolveColorMode(prev.colorMode);
      return { ...prev, colorMode: currentResolved === 'dark' ? 'light' : 'dark' };
    });
  }, []);

  const setHighContrast = useCallback((highContrast: HighContrastPreference) => {
    setState((prev) => ({ ...prev, highContrast }));
  }, []);

  const setAccentPreset = useCallback((accentPreset: AccentPreset) => {
    setState((prev) => ({ ...prev, accentPreset }));
  }, []);

  const setCustomAccentHex = useCallback((rawHex: string) => {
    const normalized = normalizeHexColor(rawHex);
    if (!normalized) return;
    setState((prev) => ({
      ...prev,
      accentPreset: 'custom',
      customAccentHex: normalized,
    }));
  }, []);

  const hydrateAppearance = useCallback((partial: Partial<AppearanceState>) => {
    setState((prev) => {
      const nextColorMode = partial.colorMode ?? prev.colorMode;
      const nextHighContrast = partial.highContrast ?? prev.highContrast;
      const nextAccentPreset = partial.accentPreset ?? prev.accentPreset;
      const nextCustomHex =
        (partial.customAccentHex ? normalizeHexColor(partial.customAccentHex) : null) ??
        prev.customAccentHex;

      if (
        nextColorMode === prev.colorMode &&
        nextHighContrast === prev.highContrast &&
        nextAccentPreset === prev.accentPreset &&
        nextCustomHex === prev.customAccentHex
      ) {
        return prev;
      }

      return {
        colorMode: nextColorMode,
        highContrast: nextHighContrast,
        accentPreset: nextAccentPreset,
        customAccentHex: nextCustomHex,
      };
    });
  }, []);

  const resolvedColorMode = resolveColorMode(state.colorMode);
  const resolvedHighContrast = resolveHighContrast(state.highContrast);
  const activeAccentHex = getActiveAccentHex(state.accentPreset, state.customAccentHex);

  const value = useMemo<AppearanceContextValue>(
    () => ({
      ...state,
      resolvedColorMode,
      resolvedHighContrast,
      activeAccentHex,
      setColorMode,
      toggleColorMode,
      setHighContrast,
      setAccentPreset,
      setCustomAccentHex,
      hydrateAppearance,
    }),
    [
      state,
      resolvedColorMode,
      resolvedHighContrast,
      activeAccentHex,
      setColorMode,
      toggleColorMode,
      setHighContrast,
      setAccentPreset,
      setCustomAccentHex,
      hydrateAppearance,
    ]
  );

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
};

export function useAppearance(): AppearanceContextValue {
  const ctx = useContext(AppearanceContext);
  if (!ctx) {
    throw new Error('useAppearance must be used inside AppearanceProvider');
  }
  return ctx;
}
