import { satteri } from '@astrojs/markdown-satteri';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import trailerApproval from './src/content/media/web-009a-imp02-approval.json' with { type: 'json' };
import { verifyPublicFiles, verifySubmittedTrailer } from './src/lib/content/media-files.ts';
import { mediaSchema, trailerCatalogSchema } from './src/lib/content/schema.ts';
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
      'astro:config:setup': async ({ config, command, addWatchFile }) => {
        if (command === 'preview' || command === 'sync') return;
        const path = 'src/content/media/registry.json';
        const registryFile = new URL(path, config.root);
        addWatchFile(registryFile);
        const source = await readFile(registryFile, 'utf8');
        const registry = mediaSchema.safeParse(readStrictJson(source, path));
        if (!registry.success) {
          throw new Error(`${path}: ${registry.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join(', ')}`);
        }
        const catalogPath = 'src/content/media/trailers.json';
        const catalog = trailerCatalogSchema.parse(readStrictJson(
          await readFile(new URL(catalogPath, config.root), 'utf8'), catalogPath,
        ));
        const trailers = trailerApproval.files
          .filter(({ path, githubApproved, webApproved }) => path.startsWith('public/trailers/') && githubApproved && webApproved)
          .map((asset) => ({ ...asset, path: asset.path.slice('public'.length) }))
          .filter(({ path }) => !catalog[path.split('/')[2]]?.submission);
        for (const [slug, entry] of Object.entries(catalog)) {
          if (!registry.data.items.some(asset => asset.id === entry.posterAsset && asset.kind === 'videoPoster'
            && asset.githubApproved && asset.webApproved)) throw new Error(`${slug}: trailer poster is missing or unapproved`);
          for (const lang of ['ja', 'en']) await readFile(new URL(`src/content/games/${lang}/${slug}.md`, config.root));
          if (!entry.submission) {
            if (entry.webApprovalRef !== trailerApproval.approvalRef
              || ![entry.src, ...Object.values(entry.captions)].every(path => trailers.some(file => file.path === path))) {
              throw new Error(`${slug}: trailer does not match the legacy approval record`);
            }
            continue;
          }
          const { files } = entry.submission;
          trailers.push({ ...files.video, path: entry.src }, ...['ja', 'en'].map(lang => ({
            ...files[lang], path: entry.captions[lang],
          })));
        }
        const publicDir = fileURLToPath(config.publicDir);
        await verifyPublicFiles(publicDir, registry.data.items, trailers);
        for (const entry of Object.values(catalog)) await verifySubmittedTrailer(publicDir, entry);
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
