import type { Language } from '../../i18n';

export const newsCopy = {
  ja: {
    all: 'すべて',
    filterLabel: 'カテゴリで絞り込む',
    noCategoryPosts: 'このカテゴリの記事はまだありません。',
    relatedGame: '関連作品',
    published: '公開日',
    updated: '更新日',
  },
  en: {
    all: 'All',
    filterLabel: 'Filter by category',
    noCategoryPosts: 'There are no articles in this category yet.',
    relatedGame: 'Related game',
    published: 'Published',
    updated: 'Updated',
  },
} satisfies Record<Language, Record<string, string>>;
