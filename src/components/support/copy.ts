import type { Language } from '../../i18n';

export const supportCopy = {
  ja: {
    intro: 'ゲームに関するよくある質問・お問い合わせ。',
    general: 'サイト・共通',
    contactIntro: '作品に関するお問い合わせと不具合報告の窓口です。',
    reportGuide: '不具合のご報告には、作品名、プレイ環境、発生した状況、再現手順をお知らせください。不要な個人情報は含めないでください。',
    viewNews: 'お知らせを見る',
    backToSupport: 'サポートへ戻る',
  },
  en: {
    intro: 'Find answers to common questions about our games and see how to get in touch.',
    general: 'General',
    contactIntro: 'Get help with our games or report a bug.',
    reportGuide: 'When reporting a bug, include the game name, your setup, what happened, and the steps to reproduce it. Please leave out any personal information that is not needed.',
    viewNews: 'View news',
    backToSupport: 'Back to support',
  },
} satisfies Record<Language, Record<string, string>>;
