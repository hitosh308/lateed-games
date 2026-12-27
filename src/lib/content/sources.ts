import { readdir, readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { visit } from 'jsonc-parser';
import type { SatteriProcessorOptions } from '@astrojs/markdown-satteri';
import type { Loader } from 'astro/loaders';
import { file, glob } from 'astro/loaders';
import { parseFrontmatter } from 'astro/markdown';
import { isLanguage, isSlug } from '../routing.ts';
import { isInternalLink, isSteamUrl } from './links.ts';

export function readStrictJson(source: string, path: string): Record<string, unknown> {
  const keys: Set<string>[] = [];
  visit(source, {
    onObjectBegin: () => { keys.push(new Set()); },
    onObjectEnd: () => { keys.pop(); },
    onObjectProperty: (key, _, __, line) => {
      const current = keys.at(-1);
      if (current?.has(key)) throw new Error(`${path}:${line + 1}: duplicate JSON key`);
      current?.add(key);
    },
    onError: (_, __, ___, line) => { throw new Error(`${path}:${line + 1}: invalid JSON`); },
  }, { disallowComments: true, allowTrailingComma: false });
  const value: unknown = JSON.parse(source);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${path}: expected a JSON object`);
  }
  return value as Record<string, unknown>;
}

export function singleton(path: string) {
  return file(path, { parser: (source) => ({ data: readStrictJson(source, path) }) });
}

type MarkdownCollection = 'games' | 'posts' | 'legal';

export function markdownId(collection: MarkdownCollection, path: string): string {
  const [lang, filename, ...rest] = path.split('/');
  const slug = filename?.endsWith('.md') ? filename.slice(0, -3) : '';
  if (!isLanguage(lang) || !isSlug(slug) || rest.length || (collection === 'legal' && slug !== 'privacy')) {
    throw new Error(`src/content/${collection}/${path}: expected ja|en/<valid-slug>.md`);
  }
  return `${lang}/${slug}`;
}

const maxBodyLength = 32_000;
const maxMarkdownBytes = 128 * 1024;

async function validateMarkdownFiles(root: URL, collection: MarkdownCollection) {
  const base = new URL(`src/content/${collection}/`, root);
  const top = await readdir(base, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const dir of top) {
    if (!isLanguage(dir.name) || !dir.isDirectory()) {
      throw new Error(`src/content/${collection}/${dir.name}: expected a ja or en directory`);
    }
    const entries = await readdir(new URL(dir.name + '/', base), { withFileTypes: true });
    for (const entry of entries) {
      const relativePath = `${dir.name}/${entry.name}`;
      markdownId(collection, relativePath);
      const location = `src/content/${collection}/${relativePath}`;
      if (!entry.isFile()) throw new Error(`${location}: expected a regular Markdown file`);
      const source = await readFile(new URL(relativePath, base));
      if (source.byteLength > maxMarkdownBytes) throw new Error(`${location}: Markdown file exceeds 128 KiB`);
      const markdown = source.toString('utf8');
      if (/^---\r?\n[\s\S]*?^---(?:\r?\n|$)/m.exec(markdown)?.index !== 0) {
        throw new Error(`${location}: YAML frontmatter fences are required`);
      }
      try {
        parseFrontmatter(markdown);
      } catch (error) {
        const yaml = error as { code?: string; linePos?: { line: number }[] };
        const line = yaml.linePos?.[0]?.line;
        const reason = yaml.code === 'DUPLICATE_KEY' ? 'duplicate YAML key' : 'invalid YAML frontmatter';
        throw new Error(`${location}${line ? `:${line}` : ''}: ${reason}`);
      }
    }
  }
}

export function markdownCollection(collection: MarkdownCollection): Loader {
  const loader = glob({
    base: './src/content',
    pattern: `${collection}/{ja,en}/*.md`,
    generateId: ({ entry }) => markdownId(collection, entry.slice(collection.length + 1)),
  });
  return {
    ...loader,
    async load(context) {
      await validateMarkdownFiles(context.config.root, collection);
      await loader.load(context);
    },
  };
}

export const markdownRules: SatteriProcessorOptions['mdastPlugins'] = [
  ({ source, fileURL }) => {
    const path = fileURL ? relative(process.cwd(), fileURLToPath(fileURL)) : 'Markdown';
    const forbidden = (reason: string) => { throw new Error(`${path}: ${reason}`); };
    if (source.trim().length === 0) forbidden('Markdown body is required');
    if (Array.from(source).length > maxBodyLength) forbidden('Markdown body exceeds 32,000 characters');
    const verifyLink = ({ url }: { url: string }) => {
      if (!isInternalLink(url) && !isSteamUrl(url)) forbidden('Markdown link is outside the URL allowlist');
    };
    return {
      name: 'site-markdown-rules',
      html: () => forbidden('Raw HTML is forbidden in Markdown'),
      image: () => forbidden('Markdown images must use a registry field'),
      imageReference: () => forbidden('Markdown images must use a registry field'),
      heading: ({ depth }) => { if (depth === 1) forbidden('Markdown headings must start at level 2'); },
      link: verifyLink,
      definition: verifyLink,
    };
  },
];
