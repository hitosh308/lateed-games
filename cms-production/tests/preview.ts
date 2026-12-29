import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { copyMediaFixtureProject, writeFixtureFiles } from '../../tests/fixtures/isolated-media.ts';
import { cmsContent, cmsMedia } from './content-fixture.ts';
import type { mockGitHub } from './github-api.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const astro = join(root, 'node_modules/astro/bin/astro.mjs');
const exec = promisify(execFile);

export async function isolatedPreview(directory: string) {
  await mkdir(directory, { recursive: true });
  await copyMediaFixtureProject(root, directory);
  await writeFixtureFiles(directory, { ...cmsContent, ...await cmsMedia() });

  return {
    seed(files: Record<string, string | Buffer>) { return writeFixtureFiles(directory, files); },
    async apply(github: Awaited<ReturnType<typeof mockGitHub>>, ...revisions: string[]) {
      for (const revision of revisions) {
        const files = github.files(revision);
        if (!files?.length) throw new Error('Expected saved files from mock GitHub at ' + revision);
        for (const path of files) {
          const raw = github.rawBytes(path, revision);
          const file = join(directory, path);
          if (raw === undefined) {
            await rm(file, { force: true });
            continue;
          }
          await mkdir(dirname(file), { recursive: true });
          await writeFile(file, raw);
        }
      }
    },
    async restore(github: Awaited<ReturnType<typeof mockGitHub>>, revision: string) {
      const files = github.files(revision);
      if (!files?.length) throw new Error('Expected fixture paths to restore');
      for (const path of files) {
        const original = github.rawBytes(path);
        if (original === undefined) await rm(join(directory, path), { force: true });
        else await writeFixtureFiles(directory, { [path]: original });
      }
    },
    async build() {
      try {
        await exec(process.execPath, [astro, 'build'], {
          cwd: directory,
          env: { ...process.env, SITE_BUILD_MODE: 'preview', ASTRO_TELEMETRY_DISABLED: '1' },
        });
      } catch (error) {
        const failure = error as Error & { stdout?: string; stderr?: string };
        throw new Error([failure.message, failure.stdout, failure.stderr].filter(Boolean).join('\n'), { cause: error });
      }
    },
    page(path: string) {
      return readFile(join(directory, 'dist', path, 'index.html'), 'utf8');
    },
  };
}
