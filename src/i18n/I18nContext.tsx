import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import {
  detectInitialLanguage,
  formatCompactEuro,
  formatEuro,
  formatSignedEuro,
  getTranslations,
  LANGUAGE_STORAGE_KEY,
  localizeBiome,
  type Language,
  type TranslationDictionary,
} from './translations';

interface I18nContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  toggleLang: () => void;
  t: TranslationDictionary;
  money: (amount: number) => string;
  signedMoney: (amount: number) => string;
  compactMoney: (amount: number) => string;
  biomeName: (biome: string) => string;
}

const DEFAULT_LANG: Language = 'en';

const fallbackContextValue: I18nContextValue = {
  lang: DEFAULT_LANG,
  setLang: () => {},
  toggleLang: () => {},
  t: getTranslations(DEFAULT_LANG),
  money: (amount: number) => formatEuro(amount, DEFAULT_LANG),
  signedMoney: (amount: number) => formatSignedEuro(amount, DEFAULT_LANG),
  compactMoney: (amount: number) => formatCompactEuro(amount, DEFAULT_LANG),
  biomeName: (biome: string) => localizeBiome(biome, DEFAULT_LANG),
};

const I18nContext = createContext<I18nContextValue | null>(null);

export const LanguageProvider: React.FC<{
  initialLang?: Language;
  children: React.ReactNode;
}> = ({ initialLang, children }) => {
  const [lang, setLangState] = useState<Language>(() => initialLang ?? detectInitialLanguage());

  const setLang = useCallback((nextLang: Language) => {
    setLangState(nextLang);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage?.setItem(LANGUAGE_STORAGE_KEY, nextLang);
      } catch {
        // Ignore storage write errors.
      }
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => {
      const next: Language = prev === 'de' ? 'en' : 'de';
      if (typeof window !== 'undefined') {
        try {
          window.localStorage?.setItem(LANGUAGE_STORAGE_KEY, next);
        } catch {
          // Ignore storage write errors.
        }
      }
      return next;
    });
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      setLang,
      toggleLang,
      t: getTranslations(lang),
      money: (amount: number) => formatEuro(amount, lang),
      signedMoney: (amount: number) => formatSignedEuro(amount, lang),
      compactMoney: (amount: number) => formatCompactEuro(amount, lang),
      biomeName: (biome: string) => localizeBiome(biome, lang),
    }),
    [lang, setLang, toggleLang]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (ctx) {
    return ctx;
  }
  const detected = detectInitialLanguage();
  if (detected !== DEFAULT_LANG) {
    return {
      lang: detected,
      setLang: (nextLang: Language) => {
        if (typeof window !== 'undefined') {
          try {
            window.localStorage?.setItem(LANGUAGE_STORAGE_KEY, nextLang);
          } catch {
            // Ignore.
          }
        }
      },
      toggleLang: () => {},
      t: getTranslations(detected),
      money: (amount: number) => formatEuro(amount, detected),
      signedMoney: (amount: number) => formatSignedEuro(amount, detected),
      compactMoney: (amount: number) => formatCompactEuro(amount, detected),
      biomeName: (biome: string) => localizeBiome(biome, detected),
    };
  }
  return fallbackContextValue;
}
