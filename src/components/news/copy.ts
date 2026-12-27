import type { Language } from '../../i18n';

export const newsCopy = {
  ja: {
    intro: '作品の最新情報と開発日誌。',
    all: 'すべて',
    filterLabel: 'カテゴリで絞り込む',
    noCategoryPosts: 'このカテゴリの記事はまだありません。',
    conceptThumbnail: '開発イメージ',
    relatedGame: '関連作品',
    viewGame: '作品を見る',
    published: '公開日',
    updated: '更新日',
  },
  en: {
    intro: 'Game news and development logs.',
    all: 'All',
    filterLabel: 'Filter by category',
    noCategoryPosts: 'There are no articles in this category yet.',
    conceptThumbnail: 'Development concept',
    relatedGame: 'Related game',
    viewGame: 'View game',
    published: 'Published',
    updated: 'Updated',
  },
} satisfies Record<Language, Record<string, string>>;
