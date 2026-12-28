import { satteri } from '@astrojs/markdown-satteri';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import trailerApproval from './src/content/media/web-009a-imp02-approval.json' with { type: 'json' };
import { readBuildOptions, requirePreview } from './src/lib/content/build-mode.ts';
import { verifyPublicFiles } from './src/lib/content/media-files.ts';
import { mediaSchema } from './src/lib/content/schema.ts';
import { markdownRules, readStrictJson } from './src/lib/content/sources.ts';
import { siteOrigin } from './src/lib/routing.ts';

export default defineConfig({
  site: siteOrigin,
  output: 'static',
  trailingSlash: 'always',
  prerenderConflictBehavior: 'error',
  build: { format: 'directory' },
  server: {
    port: 4321,
    headers: { 'X-Robots-Tag': 'noindex' },
  },
  integrations: [{
    name: 'lateed-publication-gate',
    hooks: {
      'astro:config:setup': async ({ config, command }) => {
        requirePreview(readBuildOptions().mode);
        if (command === 'preview' || command === 'sync') return;
        const path = 'src/content/media/registry.json';
        const source = await readFile(new URL(path, config.root), 'utf8');
        const registry = mediaSchema.safeParse(readStrictJson(source, path));
        if (!registry.success) {
          throw new Error(`${path}: ${registry.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join(', ')}`);
        }
        const trailers = trailerApproval.files
          .filter(({ path, githubApproved, webApproved }) => path.startsWith('public/trailers/') && githubApproved && webApproved)
          .map((asset) => ({ ...asset, path: asset.path.slice('public'.length) }));
        await verifyPublicFiles(fileURLToPath(config.publicDir), registry.data.items, trailers);
      },
    },
  }],
  markdown: {
    processor: satteri({ mdastPlugins: markdownRules }),
  },
  vite: {
    plugins: [tailwindcss()],
    server: { strictPort: true },
    preview: { strictPort: true, headers: { 'X-Robots-Tag': 'noindex' } },
  },
});
