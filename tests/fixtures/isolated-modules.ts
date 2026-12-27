import { mkdir, readdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';

// Astro and Vite write .astro, .vite, and .vite-temp beside the installed packages.
// Give each fixture its own node_modules directory and link only the packages.
export async function linkFixturePackages(root: string, fixture: string) {
  const source = join(root, 'node_modules');
  const target = join(fixture, 'node_modules');
  await mkdir(target);
  const packages = (await readdir(source)).filter((name) => !name.startsWith('.'));
  await Promise.all(packages.map((name) => symlink(join(source, name), join(target, name), 'junction')));
}
