import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { linkFixturePackages } from './isolated-modules.ts';

export async function copyMediaFixtureProject(root: string, target: string) {
  await Promise.all([
    ...['src', 'package.json', 'astro.config.mjs', 'tsconfig.json'].map((path) =>
      cp(join(root, path), join(target, path), { recursive: true })),
    linkFixturePackages(root, target),
    mkdir(join(target, 'public')),
  ]);

  await Promise.all([
    rm(join(target, 'src/content/games'), { recursive: true, force: true }),
    rm(join(target, 'src/content/posts'), { recursive: true, force: true }),
    // This fixture uses a fixed historical date and only its own content.
    rm(join(target, 'src/content/legal'), { recursive: true, force: true }),
    writeFile(join(target, 'src/content/media/registry.json'), '{"schemaVersion":1,"items":[]}'),
    writeFile(join(target, 'src/content/media/web-009a-imp02-approval.json'), '{"files":[]}'),
    writeFile(join(target, 'src/components/game/trailer-registrations.ts'), 'export const trailerRegistrations = {};\n'),
  ]);
}
