import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { LanguageCode } from '../types/alarm';
import fr from './fr.json';
import en from './en.json';
import it from './it.json';
import es from './es.json';
import zh from './zh.json';
import ja from './ja.json';
import pt from './pt.json';
import de from './de.json';
import el from './el.json';
import tr from './tr.json';
import ar from './ar.json';

export interface LanguageOption {
  code: LanguageCode;
  nativeName: string;
  englishName: string;
  locale: string;
  speechLang: string;
  dir?: 'ltr' | 'rtl';
}

export const LANGUAGES: LanguageOption[] = [
  { code: 'fr', nativeName: 'Français', englishName: 'French', locale: 'fr-FR', speechLang: 'fr-FR' },
  { code: 'en', nativeName: 'English', englishName: 'English', locale: 'en-US', speechLang: 'en-US' },
  { code: 'it', nativeName: 'Italiano', englishName: 'Italian', locale: 'it-IT', speechLang: 'it-IT' },
  { code: 'es', nativeName: 'Español', englishName: 'Spanish', locale: 'es-ES', speechLang: 'es-ES' },
  { code: 'pt', nativeName: 'Português', englishName: 'Portuguese', locale: 'pt-PT', speechLang: 'pt-PT' },
  { code: 'de', nativeName: 'Deutsch', englishName: 'German', locale: 'de-DE', speechLang: 'de-DE' },
  { code: 'el', nativeName: 'Ελληνικά', englishName: 'Greek', locale: 'el-GR', speechLang: 'el-GR' },
  { code: 'tr', nativeName: 'Türkçe', englishName: 'Turkish', locale: 'tr-TR', speechLang: 'tr-TR' },
  { code: 'ar', nativeName: 'العربية', englishName: 'Arabic', locale: 'ar-SA', speechLang: 'ar-SA', dir: 'rtl' },
  { code: 'zh', nativeName: '中文 (简体)', englishName: 'Chinese', locale: 'zh-CN', speechLang: 'zh-CN' },
  { code: 'ja', nativeName: '日本語', englishName: 'Japanese', locale: 'ja-JP', speechLang: 'ja-JP' },
];

type TranslationDict = typeof fr;

const DICTIONARIES: Record<LanguageCode, TranslationDict> = {
  fr,
  en,
  it,
  es,
  pt,
  de,
  el,
  tr,
  ar,
  zh,
  ja,
};

const STORAGE_KEY = 'sentinelle_language';

function isValidLang(value: string | null | undefined): value is LanguageCode {
  return (
    value === 'fr' ||
    value === 'en' ||
    value === 'it' ||
    value === 'es' ||
    value === 'pt' ||
    value === 'de' ||
    value === 'el' ||
    value === 'tr' ||
    value === 'ar' ||
    value === 'zh' ||
    value === 'ja'
  );
}

function resolvePath(obj: unknown, key: string): unknown {
  const parts = key.split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current;
}

function interpolate(str: string, params?: Record<string, string | number>): string {
  if (!params) return str;
  return str.replace(/\{(\w+)\}/g, (_match, k: string) =>
    params[k] !== undefined ? String(params[k]) : `{${k}}`
  );
}

interface I18nContextValue {
  language: LanguageCode;
  languageMeta: LanguageOption;
  setLanguage: (lang: LanguageCode) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  ttsPresets: string[];
  formatTime: (iso: string) => string;
  formatDateTime: (iso?: string, withYear?: boolean) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<LanguageCode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (isValidLang(saved)) return saved;
    } catch {
      // ignore storage errors
    }
    return 'fr';
  });

  const setLanguage = useCallback((lang: LanguageCode) => {
    setLanguageState(lang);
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // ignore storage errors
    }
  }, []);

  const languageMeta = useMemo(
    () => LANGUAGES.find((l) => l.code === language) ?? LANGUAGES[0],
    [language]
  );

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = languageMeta.locale;
      document.documentElement.dir = languageMeta.dir ?? 'ltr';
    }
  }, [languageMeta.locale, languageMeta.dir]);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>): string => {
      const raw =
        resolvePath(DICTIONARIES[language], key) ??
        resolvePath(DICTIONARIES.fr, key);
      if (typeof raw === 'string') {
        return interpolate(raw, params);
      }
      return key;
    },
    [language]
  );

  const ttsPresets = useMemo(
    () => DICTIONARIES[language].tts.presets ?? DICTIONARIES.fr.tts.presets,
    [language]
  );

  const formatTime = useCallback(
    (iso: string): string => {
      return new Date(iso).toLocaleTimeString(languageMeta.locale, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    },
    [languageMeta.locale]
  );

  const formatDateTime = useCallback(
    (iso?: string, withYear = true): string => {
      if (!iso) return t('equipments.unknown');
      return new Date(iso).toLocaleString(languageMeta.locale, {
        day: '2-digit',
        month: '2-digit',
        ...(withYear ? { year: 'numeric' as const } : {}),
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    },
    [languageMeta.locale, t]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      languageMeta,
      setLanguage,
      t,
      ttsPresets,
      formatTime,
      formatDateTime,
    }),
    [language, languageMeta, setLanguage, t, ttsPresets, formatTime, formatDateTime]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within an I18nProvider');
  }
  return ctx;
}
