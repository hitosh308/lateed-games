import { expect, test, type Browser, type Route } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { messages } from '../../src/i18n/index';
import { gamePair } from '../fixtures/foundation';
import { copyMediaFixtureProject, registerLegacyFixtureTrailers } from '../fixtures/isolated-media';

const exec = promisify(execFile);
const root = process.cwd();
const origin = 'https://trailer-fixture.test';
const directory = '/trailers/the-last-world/';
const videoPath = directory + 'fixture.webm';
const posterPath = '/media/fixture-poster.png';
const captions = { ja: '字幕の動作確認', en: 'Caption fixture' };
const description = { ja: '映像の説明の動作確認', en: 'Video description fixture' };
let fixture: string;
let videoBytes: Buffer;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(60_000);
  fixture = await mkdtemp(join(tmpdir(), 'web009b-trailer-'));
  [videoBytes] = await Promise.all([recordFixture(browser), buildFixture(fixture)]);
});

test.afterAll(async () => {
  if (fixture) await rm(fixture, { recursive: true, force: true });
});

for (const lang of ['ja', 'en'] as const) {
  test(`trailer placement, lazy loading, subtitles and focus (${lang})`, async ({ page }) => {
    const url = `/${lang}/games/the-last-world/`;
    const playLabel = lang === 'ja' ? 'トレーラーを見る' : 'Watch trailer';
    const closeLabel = lang === 'ja' ? '閉じる' : 'Close';

    await page.route(`${origin}/**`, serveFixture);
    const requests: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith(directory)) requests.push(path);
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(origin + url);
    const hero = page.locator('.game-hero');
    const button = hero.getByRole('button', { name: playLabel + ' · 0:03' });
    await expect(button).toBeVisible();
    await expect(button.locator('time')).toHaveAttribute('datetime', 'PT3S');
    await expect.poll(() => button.locator('img').evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(320);
    const cta = hero.getByRole('link', { name: messages[lang].cta.readDevelopment });
    await expect(cta).toHaveAttribute('href', `/${lang}/news/`);
    await expect(hero.getByText(/実際のゲーム画面|actual gameplay/).first()).toBeVisible();

    // Each viewport is measured in one synchronous layout snapshot so scroll
    // anchoring or responsive reflow cannot shift the coordinate system between reads.
    const measure = () => hero.evaluate((node, href) => {
      const rect = (selector: string) => {
        const { x, y, width, height } = node.querySelector(selector)!.getBoundingClientRect();
        return { x, y, width, height };
      };
      return {
        title: rect('h1'),
        trailer: rect('button[data-trailer-open]'),
        summary: rect('.intro-copy'),
        cta: rect(`.game-hero-actions a[href="${href}"]`),
        scrollWidth: document.documentElement.scrollWidth,
      };
    }, `/${lang}/news/`);
    const desktopLayout = await measure();
    const { title, trailer: desktop } = desktopLayout;
    expect(title.width).toBeGreaterThan(0);
    expect(title.height).toBeGreaterThan(0);
    expect(desktop.x).toBeGreaterThanOrEqual(title.x + title.width);
    expect(desktop.y).toBeLessThan(title.y + title.height);
    expect(desktop.width / desktop.height).toBeCloseTo(16 / 9, 2);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileLayout = await measure();
    const { trailer: mobile, summary, cta: action } = mobileLayout;
    expect(summary.width).toBeGreaterThan(0);
    expect(summary.height).toBeGreaterThan(0);
    expect(action.width).toBeGreaterThan(0);
    expect(action.height).toBeGreaterThan(0);
    expect(mobile.y).toBeGreaterThanOrEqual(summary.y + summary.height);
    expect(action.y).toBeGreaterThanOrEqual(mobile.y + mobile.height);
    expect(mobile.width / mobile.height).toBeCloseTo(16 / 9, 2);
    expect(mobileLayout.scrollWidth).toBe(390);

    const dialog = page.getByRole('dialog');
    const video = page.locator('video');
    await expect(video).toHaveAttribute('preload', 'none');
    await expect(video).not.toHaveAttribute('src');
    await expect(video).not.toHaveAttribute('autoplay');
    await expect(video).not.toHaveAttribute('loop');
    await expect(video.locator('track[src]')).toHaveCount(0);
    expect(requests).toEqual([]);

    await button.focus();
    await button.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: closeLabel })).toBeFocused();
    await expect.poll(() => video.evaluate((node) => (node as HTMLVideoElement).currentTime)).toBeGreaterThan(0.1);
    expect(requests).toContain(videoPath);
    await expect.poll(() => video.evaluate((node) => {
      const selected = Array.from((node as HTMLVideoElement).textTracks).find((track) => track.mode === 'showing');
      return selected && { lang: selected.language, text: (selected.cues?.[0] as VTTCue | undefined)?.text };
    })).toEqual({ lang, text: captions[lang] });

    const otherLang = lang === 'ja' ? 'en' : 'ja';
    await video.evaluate((node, language) => {
      for (const track of (node as HTMLVideoElement).textTracks) {
        track.mode = track.language === language ? 'showing' : 'disabled';
      }
    }, otherLang);
    await expect.poll(() => video.evaluate((node, language) => {
      const selected = Array.from((node as HTMLVideoElement).textTracks).find((track) => track.language === language);
      return (selected?.cues?.[0] as VTTCue | undefined)?.text;
    }, otherLang)).toBe(captions[otherLang]);

    await dialog.locator('summary').click();
    await expect(dialog.getByText(description[lang])).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
    await expect.poll(() => video.evaluate((node) => (node as HTMLVideoElement).paused)).toBe(true);
    const stopped = await video.evaluate((node) => (node as HTMLVideoElement).currentTime);

    await button.click();
    await expect.poll(() => video.evaluate((node) => (node as HTMLVideoElement).paused)).toBe(false);
    expect(await video.evaluate((node) => (node as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(stopped);
    await expect.poll(() => video.evaluate((node) =>
      Array.from((node as HTMLVideoElement).textTracks).find((track) => track.mode === 'showing')?.language,
    )).toBe(otherLang);
    await dialog.getByRole('button', { name: closeLabel }).click();
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
    await expect.poll(() => video.evaluate((node) => (node as HTMLVideoElement).paused)).toBe(true);
  });
}

test.describe('mobile trailer playback', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('a blocked opening tap leaves a manual play button', async ({ page }) => {
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play;
      let blockOpeningPlay = true;
      HTMLMediaElement.prototype.play = function () {
        if (!navigator.userActivation.isActive || blockOpeningPlay) {
          blockOpeningPlay = false;
          return Promise.reject(new DOMException('Playback requires another tap', 'NotAllowedError'));
        }
        return play.call(this);
      };
    });
    await page.route(`${origin}/**`, serveFixture);
    await page.goto(origin + '/en/games/the-last-world/');
    await page.getByRole('button', { name: 'Watch trailer · 0:03' }).tap();
    const dialog = page.getByRole('dialog');
    const manual = dialog.getByRole('button', { name: 'Play video' });
    const video = dialog.locator('video');
    await expect(manual).toBeVisible();
    await expect(dialog.getByRole('status')).toBeHidden();
    await expect(video).toHaveAttribute('controls');
    await expect(video).toHaveAttribute('playsinline');
    await manual.tap();
    await expect.poll(() => video.evaluate((node) => (node as HTMLVideoElement).currentTime)).toBeGreaterThan(0.1);
    await expect(manual).toBeHidden();
  });
});

test('a caption load failure leaves the video playing', async ({ page }) => {
  await page.route(`${origin}/**`, serveFixture);
  await page.route(origin + directory + 'en.vtt', (route) => route.fulfill({ status: 404 }));
  await page.goto(origin + '/en/games/the-last-world/');
  await page.getByRole('button', { name: 'Watch trailer · 0:03' }).click();
  const dialog = page.getByRole('dialog');
  await expect.poll(() => dialog.locator('track[srclang="en"]').evaluate((track) =>
    (track as HTMLTrackElement).readyState,
  )).toBe(3);
  await expect.poll(() => dialog.locator('video').evaluate((video) => (video as HTMLVideoElement).currentTime)).toBeGreaterThan(0.1);
  await expect(dialog.getByRole('status')).toBeHidden();
});

test('a failed video offers the direct link and retries on reopen', async ({ page }) => {
  let failVideo = true;
  await page.route(`${origin}/**`, serveFixture);
  await page.route(origin + videoPath, (route) => failVideo ? route.fulfill({ status: 404 }) : route.fallback());
  await page.goto(origin + '/en/games/the-last-world/');
  const trigger = page.getByRole('button', { name: 'Watch trailer · 0:03' });
  await trigger.click();
  const dialog = page.getByRole('dialog');
  const directLink = dialog.getByRole('link', { name: 'Open the video file' });
  await expect(directLink).toBeVisible();
  await expect(directLink).toHaveAttribute('href', videoPath);
  await expect(dialog.getByRole('button', { name: 'Play video' })).toBeHidden();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(trigger).toBeFocused();
  failVideo = false;
  await trigger.click();
  await expect.poll(() => dialog.locator('video').evaluate((video) => (video as HTMLVideoElement).currentTime)).toBeGreaterThan(0.1);
  await expect(directLink).toBeHidden();
});

test('two shared trailer players can open independently in the brand overlay layout', async ({ page }) => {
  await page.route(`${origin}/**`, serveFixture);
  await page.goto(origin + '/trailer-fixture/');
  const buttons = page.getByRole('button', { name: 'Watch trailer · 0:03' });
  await expect(buttons).toHaveCount(2);
  await buttons.nth(1).click();
  const players = page.locator('[data-trailer-player]');
  await expect(players.nth(0).locator('video')).not.toHaveAttribute('src');
  await expect(players.nth(1).getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(buttons.nth(1)).toBeFocused();
});

async function serveFixture(route: Route) {
  const path = new URL(route.request().url()).pathname;
  if (path === videoPath) {
    await route.fulfill({ body: videoBytes, contentType: 'video/webm' });
    return;
  }
  for (const [lang, text] of Object.entries(captions)) {
    if (path !== directory + lang + '.vtt') continue;
    await route.fulfill({
      body: `WEBVTT\n\n00:00:00.000 --> 00:00:03.000 line:10%\n${text}\n`,
      contentType: 'text/vtt',
    });
    return;
  }
  await route.fulfill({ path: join(fixture, 'dist', path.endsWith('/') ? path + 'index.html' : path) });
}

async function recordFixture(browser: Browser): Promise<Buffer> {
  const source = await browser.newPage();
  try {
    return Buffer.from(await source.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const context = canvas.getContext('2d')!;
      let step = 0;
      const draw = () => {
        context.fillStyle = ++step % 2 ? '#173744' : '#245064';
        context.fillRect(0, 0, 160, 90);
      };
      const stream = canvas.captureStream(15);
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { chunks.push(event.data); };
      const recorded = new Promise<void>((resolve, reject) => {
        recorder.onstop = () => resolve();
        recorder.onerror = reject;
      });
      draw();
      const timer = window.setInterval(draw, 67);
      recorder.start();
      window.setTimeout(() => recorder.stop(), 3000);
      try {
        await recorded;
        return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
      } finally {
        window.clearInterval(timer);
        stream.getTracks().forEach((track) => track.stop());
      }
    }));
  } finally {
    await source.close();
  }
}

async function buildFixture(temp: string) {
  await copyMediaFixtureProject(root, temp);
  for (const { lang, path, data, body } of gamePair('the-last-world')) {
    await mkdir(join(temp, 'src/content/games', lang), { recursive: true });
    await writeFile(join(temp, 'src/content', path), `---\n${JSON.stringify(data)}\n---\n\n${body}\n`);
  }

  await mkdir(join(temp, 'public/media'), { recursive: true });
  await sharp({ create: { width: 320, height: 180, channels: 3, background: '#274a58' } })
    .png().toFile(join(temp, 'public', posterPath));
  await writeFile(join(temp, 'src/content/media/registry.json'), JSON.stringify({
    schemaVersion: 1,
    items: [{
      id: 'fixture-poster', path: posterPath, kind: 'videoPoster', width: 320, height: 180,
      alt: { ja: 'テスト画像', en: 'Test image' }, caption: { ja: '表示確認用', en: 'Layout fixture' },
      licenseRecordId: 'FIXTURE', githubApproved: true, webApproved: true,
      githubApprovalRef: 'FIXTURE', webApprovalRef: 'FIXTURE',
    }],
  }));
  await registerLegacyFixtureTrailers(temp, {
      'the-last-world': {
        src: videoPath, posterAsset: 'fixture-poster', webApprovalRef: 'FIXTURE', durationSeconds: 3,
        captions: { ja: directory + 'ja.vtt', en: directory + 'en.vtt' }, description,
      },
    }, await readFile(join(root, 'tests/brand/fixtures/trailer.webm')));
  await writeFile(join(temp, 'src/pages/trailer-fixture.astro'), `---
import TrailerPlayer from '../components/shared/TrailerPlayer.astro';
import { getGameTrailer } from '../components/game/trailers';
import SiteLayout from '../layouts/SiteLayout.astro';
import { loadSiteContent } from '../lib/content';
import { makePageMeta } from '../lib/seo';
const content = await loadSiteContent();
const route = { kind: 'home', lang: 'en' } as const;
const trailer = getGameTrailer('the-last-world', 'en', content);
---
<SiteLayout lang="en" route={route} meta={makePageMeta(route, content, content.options.mode)} content={content}>
  <div style="max-width: 640px">
    <TrailerPlayer lang="en" trailer={trailer} variant="overlay" />
    <TrailerPlayer lang="en" trailer={trailer} variant="overlay" />
  </div>
</SiteLayout>
`);

  await exec(process.execPath, [join(root, 'node_modules/astro/bin/astro.mjs'), 'build'], {
    cwd: temp,
    env: { ...process.env, SITE_BUILD_MODE: 'preview', ASTRO_TELEMETRY_DISABLED: '1' },
  });
}
