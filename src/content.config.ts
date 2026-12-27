import { defineCollection } from 'astro:content';
import { gameSchema, postSchema, settingsSchema, faqSchema, mediaSchema, legalSchema } from './lib/content/schema.ts';
import { markdownCollection, singleton } from './lib/content/sources.ts';

export const collections = {
  games: defineCollection({ loader: markdownCollection('games'), schema: gameSchema }),
  posts: defineCollection({ loader: markdownCollection('posts'), schema: postSchema }),
  legal: defineCollection({ loader: markdownCollection('legal'), schema: legalSchema }),
  settings: defineCollection({ loader: singleton('src/content/settings/site.json'), schema: settingsSchema }),
  faq: defineCollection({ loader: singleton('src/content/support/faq.json'), schema: faqSchema }),
  media: defineCollection({ loader: singleton('src/content/media/registry.json'), schema: mediaSchema }),
};
