import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repository = 'hitosh308/lateed-games';
const archive = 'lateed-static.zip';
const maxZip = 128 * 1024 * 1024;

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function packageRelease(site, output, sha) {
  const metadata = join(site, 'release.json');
  const metadataSha256 = await sha256(metadata);
  const { ci } = JSON.parse(await readFile(metadata, 'utf8'));
  execFileSync('php', [fileURLToPath(new URL('./verify-release.php', import.meta.url)), site, sha, metadataSha256],
    { stdio: 'inherit' });

  const zip = resolve(output, archive);
  execFileSync('zip', ['-q', '-X', '-D', '-r', zip, 'SHA256SUMS', 'release.json', 'static'], { cwd: site });
  const size = (await stat(zip)).size;
  if (size < 1 || size > maxZip) throw new Error('ZIP size exceeds the pull limit.');
  const publication = { sha, ci, metadataSha256, size, zipSha256: await sha256(zip) };
  await writeFile(join(output, 'publication.json'), JSON.stringify(publication), { flag: 'wx' });
}

export async function signRelease(output, sha, sequence, privateKey) {
  const { sha: builtSha, ci, metadataSha256, size, zipSha256 } = JSON.parse(
    await readFile(join(output, 'publication.json'), 'utf8'),
  );
  const zip = join(output, archive);
  if (!/^[a-f0-9]{40}$/.test(sha) || builtSha !== sha || !/^[1-9][0-9]{0,9}$/.test(sequence)
    || !/^https:\/\/github\.com\/hitosh308\/lateed-games\/actions\/runs\/[0-9]+$/.test(ci)
    || !/^[a-f0-9]{64}$/.test(metadataSha256)
    || !Number.isInteger(size) || size < 1 || size > maxZip || (await stat(zip)).size !== size
    || await sha256(zip) !== zipSha256) {
    throw new Error('Publication input differs from the verified build.');
  }
  const key = createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails.namedCurve !== 'prime256v1') {
    throw new Error('Expected the production P-256 private key.');
  }
  const tag = `lateed-static-${sequence}-${sha}`;
  const payload = Buffer.from(JSON.stringify({
    format: 1, repository, tag, sha, sequence: Number(sequence), ci, metadataSha256, size, zipSha256,
  }));
  const body = JSON.stringify({
    payload: payload.toString('base64'),
    signature: sign('sha256', payload, key).toString('base64'),
  });
  await writeFile(join(output, 'release-notes.json'), body, { flag: 'wx' });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, path, sha, other] = process.argv.slice(2);
  if (command === 'pack') {
    await packageRelease(resolve(path), resolve(other), sha);
  } else if (command === 'sign') {
    await signRelease(resolve(path), sha, other, process.env.RELEASE_SIGNING_KEY);
  } else {
    throw new Error('Usage: package-static-release.mjs pack SITE SHA OUTPUT | sign OUTPUT SHA RUN_NUMBER');
  }
}
