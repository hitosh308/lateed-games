import type { Language } from '../../i18n';

export const brandLabels = {
  ja: {
    gamesTitle: '作品一覧',
    viewGame: '作品を見る',
    gameDetails: '作品の詳細を見る',
    allNews: 'お知らせをすべて見る',
    viewSupport: 'サポートを見る',
  },
  en: {
    gamesTitle: 'Games',
    viewGame: 'View game',
    gameDetails: 'View game details',
    allNews: 'View all news',
    viewSupport: 'View support',
  },
} satisfies Record<Language, Record<string, string>>;
