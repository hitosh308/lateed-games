import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { mediaExtPattern, type MediaItem } from './schema.ts';

const maxBytes = 8 * 1024 * 1024;
const maxPixels = 40_000_000;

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
        if (size !== trailer.size || createHash('sha256').update(await readFile(name)).digest('hex') !== trailer.sha256) {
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
      if (size === 0 || size > maxBytes) throw new Error(`public${webPath}: invalid image size (max. 8 MiB)`);
      const mediaType = mediaExtPattern.exec(webPath)?.[1];
      let validImage = false;
      try {
        const image = sharp(await readFile(name), { limitInputPixels: maxPixels, failOn: 'warning' });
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
