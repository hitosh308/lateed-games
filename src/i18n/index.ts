export { default as messages } from './messages.json' with { type: 'json' };

export const languages = ['ja', 'en'] as const;
export type Language = (typeof languages)[number];

export const languageNames = { ja: '日本語', en: 'English' } satisfies Record<Language, string>;

export const alternateLanguage = { ja: 'en', en: 'ja' } satisfies Record<Language, Language>;
