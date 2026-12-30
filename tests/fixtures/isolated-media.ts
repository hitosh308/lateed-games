import { createHash } from 'node:crypto';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import type { MediaItem } from '../../src/lib/content/schema.ts';
import { fixtureInput } from './foundation.ts';
import { linkFixturePackages } from './isolated-modules.ts';

export async function writeFixtureFiles(target: string, files: Record<string, string | Buffer>) {
  await Promise.all(Object.entries(files).map(async ([path, contents]) => {
    const file = join(target, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, contents);
  }));
}

export function fixtureMarkdown({ data, body }: { data: object; body: string }) {
  return `---\n${JSON.stringify(data)}\n---\n\n${body}\n`;
}

export function fixtureImage(id: string, kind: MediaItem['kind'], decorative = false): MediaItem {
  return {
    id, kind, path: `/media/${id}.png`, width: kind === 'logo' ? 1700 : 320, height: kind === 'logo' ? 1050 : 180,
    alt: decorative ? { ja: '', en: '' } : { ja: `${id} の代替テキスト`, en: `${id} alternative text` },
    caption: { ja: `${id} のキャプション`, en: `${id} caption` },
    githubApproved: true, webApproved: true,
    licenseRecordId: 'fixture', githubApprovalRef: 'fixture', webApprovalRef: 'fixture',
  };
}

export function fixtureImageBytes({ width, height }: MediaItem, background = '#274a58') {
  return sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
}

export async function copyMediaFixtureProject(root: string, target: string) {
  await Promise.all([
    ...['src', 'package.json', 'astro.config.mjs', 'tsconfig.json'].map((path) =>
      cp(join(root, path), join(target, path), {
        recursive: true,
        filter: (source) => source !== join(root, 'src/content'),
      })),
    linkFixturePackages(root, target),
    mkdir(join(target, 'public')),
  ]);

  await writeFixtureFiles(target, {
    'src/content/settings/site.json': JSON.stringify(fixtureInput().settings),
    'src/content/support/faq.json': '{"schemaVersion":1,"items":[]}',
    'src/content/media/registry.json': '{"schemaVersion":1,"items":[]}',
    'src/content/media/web-009a-imp02-approval.json': '{"files":[]}',
    'src/content/media/trailers.json': '{}',
  });
}

export async function registerLegacyFixtureTrailers<T extends Record<string, {
  src: string;
  captions: { ja: string; en: string };
}>>(
  project: string,
  catalog: T,
  video: Buffer,
) {
  const binaries: Record<string, Buffer> = {};
  for (const { src, captions } of Object.values(catalog)) {
    binaries['public' + src] = video;
    for (const path of Object.values(captions)) {
      binaries['public' + path] = Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nFixture caption\n');
    }
  }
  const files = Object.entries(binaries).map(([path, bytes]) => ({
    path, size: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), githubApproved: true, webApproved: true,
  }));
  await writeFixtureFiles(project, {
    ...binaries,
    'src/content/media/trailers.json': JSON.stringify(catalog),
    'src/content/media/web-009a-imp02-approval.json': JSON.stringify({ approvalRef: 'FIXTURE', files }),
  });
}
