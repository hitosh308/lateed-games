import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { linkFixturePackages } from '../../tests/fixtures/isolated-modules.ts';
import type { mockGitHub } from './github-api.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const astro = join(root, 'node_modules/astro/bin/astro.mjs');
const exec = promisify(execFile);

export async function isolatedPreview(directory: string) {
  await mkdir(directory, { recursive: true });
  await Promise.all([
    ...['src', 'public', 'package.json', 'astro.config.mjs', 'tsconfig.json'].map(path =>
      cp(join(root, path), join(directory, path), { recursive: true })),
    linkFixturePackages(root, directory),
  ]);

  return {
    async apply(github: Awaited<ReturnType<typeof mockGitHub>>, ...revisions: string[]) {
      for (const revision of revisions) {
        const files = github.files(revision);
        if (!files?.length) throw new Error('Expected saved files from mock GitHub at ' + revision);
        for (const path of files) {
          const raw = github.raw(path, revision);
          if (raw === undefined) throw new Error('Missing saved blob at ' + path);
          const file = join(directory, path);
          await mkdir(dirname(file), { recursive: true });
          await writeFile(file, raw);
        }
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
