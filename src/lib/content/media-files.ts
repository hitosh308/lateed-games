import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { captionLimit, checkSize, imageLimit, imagePixelLimit, inspectMp4, inspectVtt, trailerLimit } from './media-inspection.ts';
import { mediaExtPattern, type MediaItem } from './schema.ts';

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

interface ApprovedTrailerFile {
  path: string;
  size: number;
  sha256: string;
}

export async function verifyPublicFiles(
  publicDir: string,
  media: readonly MediaItem[],
  trailers: readonly ApprovedTrailerFile[] = [],
) {
  const registered = new Map(media.map((asset) => [asset.path, asset]));
  const approvedTrailers = new Map(trailers.map((asset) => [asset.path, asset]));
  const trailerDirectories = new Set(trailers.flatMap(({ path }) => ['/trailers', path.slice(0, path.lastIndexOf('/'))]));

  const imageHashes = new Map<string, boolean>();

  async function walk(dir: string, path = '') {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const name = join(dir, entry.name);
      const webPath = `${path}/${entry.name}`;
      if (webPath === '/.gitkeep' && entry.isFile()) continue;
      if (entry.isDirectory() && (webPath === '/media' || webPath.startsWith('/media/'))) {
        if (webPath !== '/media' && ![...registered].some(([key]) => key.startsWith(webPath + '/'))) {
          throw new Error(`public${webPath}: unregistered media directory`);
        }
        await walk(name, webPath);
        continue;
      }
      if (entry.isDirectory() && trailerDirectories.has(webPath)) {
        await walk(name, webPath);
        continue;
      }
      const trailer = approvedTrailers.get(webPath);
      if (entry.isFile() && trailer) {
        const { size } = await lstat(name);
        if (size !== trailer.size || digest(await readFile(name)) !== trailer.sha256) {
          throw new Error(`public${webPath}: trailer bytes do not match the approval record`);
        }
        approvedTrailers.delete(webPath);
        continue;
      }
      const asset = registered.get(webPath);
      if (!entry.isFile() || !asset || !asset.githubApproved || !asset.webApproved) {
        throw new Error(`public${webPath}: unexpected file or missing GitHub/Web approval`);
      }
      const { size } = await lstat(name);
      if (size === 0 || size > imageLimit) throw new Error(`public${webPath}: invalid image size (max. 8 MiB)`);
      const mediaType = mediaExtPattern.exec(webPath)?.[1];
      const bytes = await readFile(name);
      const hash = digest(bytes);
      if (asset.inspection && (asset.inspection.size !== size || asset.inspection.sha256 !== hash)) {
        throw new Error(`public${webPath}: image bytes do not match the approval record`);
      }
      const prior = imageHashes.get(hash);
      if (prior || (prior !== undefined && asset.inspection)) throw new Error(`public${webPath}: duplicate image bytes`);
      imageHashes.set(hash, !!asset.inspection);
      let validImage = false;
      try {
        const image = sharp(bytes, { limitInputPixels: imagePixelLimit, failOn: 'warning' });
        const info = await image.metadata();
        const format = mediaType === 'jpg' ? 'jpeg' : mediaType === 'avif' ? 'heif' : mediaType;
        validImage = info.format === format && (mediaType !== 'avif' || info.compression === 'av1')
          && info.width === asset.width && info.height === asset.height
          && (info.pages ?? 1) === 1 && (info.orientation ?? 1) === 1;
        if (validImage) await image.stats();
      } catch {
        validImage = false;
      }
      if (!validImage) throw new Error(`public${webPath}: image format, dimensions or bytes do not match the registry`);
      registered.delete(webPath);
    }
  }

  await walk(publicDir);
  if (approvedTrailers.size > 0) throw new Error(`public${approvedTrailers.keys().next().value}: approved trailer file is missing`);
  if (registered.size > 0) throw new Error(`public${registered.keys().next().value}: registered media file is missing`);
}

export async function verifySubmittedTrailer(
  publicDir: string,
  entry: import('./schema.ts').TrailerCatalog[string],
) {
  if (!entry.submission) return;
  async function bytes(path: string, limit: number) {
    const file = join(publicDir, path);
    const { size } = await lstat(file);
    checkSize(size, limit, path);
    return Uint8Array.from(await readFile(file)).buffer;
  }
  const video = inspectMp4(await bytes(entry.src, trailerLimit));
  if (video.durationSeconds !== entry.durationSeconds) throw new Error(`${entry.src}: trailer duration does not match`);
  for (const path of Object.values(entry.captions)) {
    inspectVtt(await bytes(path, captionLimit), video.duration);
  }
}
