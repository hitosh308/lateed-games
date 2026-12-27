import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [repository, sha, output] = process.argv.slice(2);
if (process.argv.length !== 5 || !/^[a-f0-9]{40}$/.test(sha)) {
  throw new Error('Usage: node build-release.mjs FIXTURE_CLONE FULL_SHA NEW_OUTPUT_DIRECTORY');
}

function git(...args) {
  return execFileSync('git', ['-C', repository, ...args], { maxBuffer: 1024 * 1024 });
}

const remote = git('remote', 'get-url', 'origin').toString().trim();
if (!/^(?:https:\/\/github\.com\/|git@github\.com:)[A-Za-z0-9-]+\/lateed-cms-web003b-test(?:\.git)?$/.test(remote)) {
  throw new Error('origin must be the GitHub acceptance fixture repository.');
}
git('merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main');
if (git('show', sha + ':fixture-check.txt').toString().trim() !== 'pass') {
  throw new Error('The candidate fixture check must contain pass.');
}

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

const articles = ['ja', 'en'].map((language) => {
  const file = `cms-prototype/content/articles/${language}/sample.md`;
  const markdown = git('show', `${sha}:${file}`).toString('utf8');
  return `<section lang="${language}"><h2>${language}</h2><pre>${escapeHtml(markdown)}</pre></section>`;
});

const coverPath = 'public/admin/prototype-media/cms-acceptance-cover.png';
let image = '';
if (git('ls-tree', sha, '--', coverPath).length > 0) {
  const png = git('show', `${sha}:${coverPath}`);
  if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error('The fixture cover must be a PNG.');
  }
  image = `<img src="data:image/png;base64,${png.toString('base64')}" alt="検証用のカバー画像" width="48" height="48">`;
}

const html = `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; base-uri 'none'; form-action 'none'">
  <title>CMS 実機検証の公開結果</title>
</head>
<body>
  <h1>CMS 実機検証の公開結果</h1>
  <p>公開 SHA <code>${sha}</code></p>
  ${image}
  ${articles.join('\n  ')}
</body>
</html>
`;

await mkdir(output);
await writeFile(join(output, 'index.html'), html);
console.log(createHash('sha256').update(html).digest('hex') + '  index.html');
