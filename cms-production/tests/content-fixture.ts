import { fixtureInput, gamePair } from '../../tests/fixtures/foundation.ts';
import { fixtureImage, fixtureImageBytes, fixtureMarkdown } from '../../tests/fixtures/isolated-media.ts';

export const gameSlug = 'fixture-existing-game';
export const existingHero = 'fixture-hero';
export const alternateHero = 'fixture-concept';
const logo = fixtureImage('brand-logo-ivory', 'logo', true);
const media = [logo, fixtureImage(existingHero, 'concept'), fixtureImage(alternateHero, 'concept')];
const input = fixtureInput();

export const cmsContent = {
  ...Object.fromEntries([
    ...gamePair(gameSlug, { heroAsset: existingHero }),
    ...input.legal,
  ].map(record => ['src/content/' + record.path, fixtureMarkdown(record)])),
  'src/content/settings/site.json': JSON.stringify({
    ...input.settings, contact: { state: 'available', email: 'original@example.invalid', webApprovalRef: 'fixture' },
  }),
  'src/content/support/faq.json': JSON.stringify({ schemaVersion: 1, items: [] }),
  'src/content/media/trailers.json': '{}',
  'src/content/media/registry.json': JSON.stringify({ schemaVersion: 1, items: media }),
};

export async function cmsMedia() {
  return Object.fromEntries(await Promise.all(media.map(async item => ['public' + item.path, await fixtureImageBytes(item)])));
}
