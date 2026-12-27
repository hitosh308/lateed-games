import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import { linkFixturePackages } from '../fixtures/isolated-modules.ts';

export async function copyGameFixture(root: string, target: string) {
  await Promise.all([
    ...['src', 'public', 'package.json', 'astro.config.mjs', 'tsconfig.json'].map((path) =>
      cp(join(root, path), join(target, path), { recursive: true })),
    linkFixturePackages(root, target),
  ]);
}
