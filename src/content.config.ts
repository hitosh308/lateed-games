import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const games = defineCollection({
  loader: glob({ base: './src/content/games', pattern: '{ja,en}/*.md' }),
  schema: z.object({ title: z.string().min(1) }),
});

export const collections = { games };
