import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { packageRelease, signRelease } from '../package-static-release.mjs';

export const fixtureRepository = 'https://github.com/hitosh308/lateed-games';

export async function signedPublication(site, output, sha, sequence, fixtureKey, mutate) {
  const tag = `lateed-static-${sequence}-${sha}`;
  await packageRelease(site, output, sha);
  const archive = join(output, 'lateed-static.zip');
  const descriptor = join(output, 'publication.json');
  if (mutate) {
    await mutate({ site, archive });
    const bytes = await readFile(archive);
    const fields = JSON.parse(await readFile(descriptor));
    await writeFile(descriptor, JSON.stringify({
      ...fields, size: bytes.length, zipSha256: createHash('sha256').update(bytes).digest('hex'),
    }));
  }
  await signRelease(output, sha, String(sequence), fixtureKey);
  const { zipSha256, size } = JSON.parse(await readFile(descriptor));
  return {
    archive,
    ref: { ref: 'refs/tags/' + tag, object: { type: 'commit', sha } },
    release: {
      tag_name: tag, draft: false, prerelease: false, immutable: true, html_url: fixtureRepository + '/releases/tag/' + tag,
      body: await readFile(join(output, 'release-notes.json'), 'utf8'),
      assets: [{
        name: 'lateed-static.zip', size, state: 'uploaded', digest: 'sha256:' + zipSha256,
        browser_download_url: fixtureRepository + '/releases/download/' + tag + '/lateed-static.zip',
      }],
    },
  };
}
