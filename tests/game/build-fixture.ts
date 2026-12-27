import { cp, mkdir, readdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';

export async function copyGameFixture(root: string, target: string) {
  const modules = join(root, 'node_modules');
  const fixtureModules = join(target, 'node_modules');
  await Promise.all([
    ...['src', 'public', 'package.json', 'astro.config.mjs', 'tsconfig.json'].map((path) =>
      cp(join(root, path), join(target, path), { recursive: true })),
    mkdir(fixtureModules),
  ]);

  // Share installed packages while keeping Astro and Vite caches local to each build.
  const packages = (await readdir(modules)).filter((name) => !name.startsWith('.'));
  await Promise.all(packages.map((name) => symlink(join(modules, name), join(fixtureModules, name), 'junction')));
}
