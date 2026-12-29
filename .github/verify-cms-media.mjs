import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mediaSchema, trailerCatalogSchema } from '../src/lib/content/schema.ts';
import { readStrictJson } from '../src/lib/content/sources.ts';

const [base, branch] = process.argv.slice(2);
const textOnly = branch === 'cms/media/registry';
if (!textOnly && branch !== 'media-registration/pending') process.exit(0);
assert.match(base ?? '', /^[0-9a-f]{40}$/);

const registry = 'src/content/media/registry.json';
const catalog = 'src/content/media/trailers.json';
const git = (...args) => execFileSync('git', args);
const read = (revision, path) => git('show', `${revision}:${path}`);
const json = (revision, path, schema) => schema.parse(readStrictJson(read(revision, path).toString('utf8'), path));

const changes = new Map();
const fields = git('diff', '--name-status', '--no-renames', '-z', base, 'HEAD', '--').toString('utf8').split('\0');
for (let i = 0; i < fields.length - 1; i += 2) changes.set(fields[i + 1], fields[i]);

function exactDiff(expected) {
  for (const [path, status] of changes) {
    assert.equal(expected.get(path), status, `Unexpected CMS media change (${status}): ${path}`);
  }
  for (const [path, status] of expected) {
    assert.equal(changes.get(path), status, `Missing CMS media change (${status}): ${path}`);
  }
}

function regularFile(revision, path) {
  const entry = git('ls-tree', '-z', revision, '--', path).toString('utf8');
  assert.ok(entry.startsWith('100644 blob '), `Expected a regular file at ${revision}:${path}`);
}

function verifyNewFile(path, { size, sha256 }) {
  regularFile('HEAD', path);
  // Check the stored size before reading binary data from an untrusted PR.
  assert.equal(Number(git('cat-file', '-s', `HEAD:${path}`)), size, `File size differs from approval: ${path}`);
  assert.equal(createHash('sha256').update(
    execFileSync('git', ['show', `HEAD:${path}`], { maxBuffer: size + 1024 }),
  ).digest('hex'), sha256, `SHA-256 differs from approval: ${path}`);
}

function verifyImage() {
  const before = json(base, registry, mediaSchema);
  const after = json('HEAD', registry, mediaSchema);
  assert.deepEqual(after.items.slice(0, -1), before.items, 'Image registration must leave every existing record intact');
  const item = after.items.at(-1);
  assert.ok(item?.inspection, 'Image registration must append one inspected image');
  assert.ok(!before.items.some(({ id, path }) => id === item.id || path === item.path), 'Image ID or path already exists');
  const path = 'public' + item.path;
  exactDiff(new Map([[registry, 'M'], [path, 'A']]));
  verifyNewFile(path, item.inspection);
}

function verifyText() {
  exactDiff(new Map([[registry, 'M']]));
  const before = json(base, registry, mediaSchema);
  const after = json('HEAD', registry, mediaSchema);
  const fixed = ({ caption, alt, ...item }) => item;
  assert.deepEqual(after.items.map(fixed), before.items.map(fixed), 'Text edits must preserve all fixed image records and their order');
  assert.ok(!isDeepStrictEqual(before, after), 'Expected a caption or alt change');
}

function verifyTrailer() {
  const before = json(base, catalog, trailerCatalogSchema);
  const after = json('HEAD', catalog, trailerCatalogSchema);
  const edited = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    slug => !isDeepStrictEqual(Object.hasOwn(before, slug) ? before[slug] : undefined,
      Object.hasOwn(after, slug) ? after[slug] : undefined),
  );
  assert.equal(edited.length, 1, 'A trailer PR must register exactly one game');
  const [slug] = edited;
  const old = Object.hasOwn(before, slug) ? before[slug] : undefined;
  const next = Object.hasOwn(after, slug) ? after[slug] : undefined;
  assert.ok(next?.submission, 'Expected an approved trailer submission');
  const add = new Map([
    ['public' + next.src, next.submission.files.video],
    ['public' + next.captions.ja, next.submission.files.ja],
    ['public' + next.captions.en, next.submission.files.en],
  ]);
  const expected = new Map([[catalog, 'M']]);
  for (const path of add.keys()) expected.set(path, 'A');
  if (old) {
    for (const path of [old.src, old.captions.ja, old.captions.en].map(path => 'public' + path)) {
      assert.ok(!add.has(path), 'A replacement must use fresh paths for the full trailer bundle');
      expected.set(path, 'D');
    }
  }
  exactDiff(expected);
  for (const [path, record] of add) verifyNewFile(path, record);
}

if (textOnly || changes.has(registry)) {
  regularFile('HEAD', registry);
  if (textOnly) verifyText();
  else verifyImage();
} else {
  regularFile('HEAD', catalog);
  verifyTrailer();
}
