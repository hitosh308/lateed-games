import type { Language } from './index.ts';

export const languageStorageKey = 'lateed-language';

export function preferredLanguage(saved: string | null, browserLanguages: readonly string[]): Language {
  if (saved === 'ja' || saved === 'en') return saved;
  for (const value of browserLanguages) {
    try {
      const [locale] = Intl.getCanonicalLocales(value);
      if (locale) return locale.split('-')[0] === 'ja' ? 'ja' : 'en';
    } catch {
      // Ignore invalid language tags and try the next one.
    }
  }
  return 'ja';
}
