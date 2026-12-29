import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { mediaSchema } from '../src/lib/content/schema.ts';

const [base, head] = process.argv.slice(2);
assert.match(base ?? '', /^[0-9a-f]{40}$/);
if (head !== 'media-registration/pending' && head !== 'cms/media/registry') process.exit(0);

const path = 'src/content/media/registry.json';
const before = mediaSchema.parse(JSON.parse(execFileSync('git', ['show', `${base}:${path}`], { encoding: 'utf8' })));
const after = mediaSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
const stored = new Map(after.items.map(item => [item.id, item]));
const unchanged = ({ alt, caption, ...fixed }) => fixed;
for (const prior of before.items) {
  const current = stored.get(prior.id);
  if (!current || !isDeepStrictEqual(unchanged(prior), unchanged(current))) {
    throw new Error(`The CMS PR removes or changes fixed metadata for ${prior.id}.`);
  }
}
const diff = execFileSync('git', ['diff', '--name-status', '--no-renames', '-z', base, 'HEAD'], { encoding: 'utf8' })
  .split('\0').filter(Boolean);
for (let i = 0; i < diff.length; i += 2) {
  const [status, file] = diff.slice(i, i + 2);
  if (file === path) continue;
  if (head === 'media-registration/pending'
    && (file === 'src/content/media/trailers.json' || file.startsWith('public/trailers/')
      || (status === 'A' && file.startsWith('public/media/cms/')))) continue;
  throw new Error(`Unexpected file change in CMS media PR: ${file}`);
}
