import { imageSize } from 'image-size';
import { createFile, MP4BoxBuffer, type Movie } from 'mp4box';

export const imageLimit = 8 * 1024 * 1024;
export const imagePixelLimit = 40_000_000;
export const trailerLimit = 20 * 1024 * 1024;
export const captionLimit = 64 * 1024;
export const trailerDurationLimit = 600;
export const imageExtensions = { jpeg: 'jpg', png: 'png', webp: 'webp' } as const;

export function checkSize(size: number, limit: number, label: string) {
  if (size < 1 || size > limit) throw new Error(`${label}：ファイル容量が範囲外です（最大 ${limit.toLocaleString()} バイト）。`);
}

export function inspectImage(bytes: ArrayBuffer) {
  checkSize(bytes.byteLength, imageLimit, '画像');
  const data = new Uint8Array(bytes);
  const { type, width, height, orientation, images } = imageSize(data);
  const format = type === 'jpg' ? 'jpeg' : type;
  if (format !== 'jpeg' && format !== 'png' && format !== 'webp') {
    throw new Error('画像は JPEG、PNG、WebP を選択してください。');
  }
  if ((orientation ?? 1) !== 1 || (images?.length ?? 1) !== 1
    || !width || !height || width > 10_000 || height > 10_000 || width * height > imagePixelLimit) {
    throw new Error('画像の寸法、向き、またはフレーム数が対応範囲外です。');
  }
  if (format !== 'jpeg') {
    const view = new DataView(bytes);
    const png = format === 'png';
    let offset = png ? 8 : 12;
    while (offset + 8 <= bytes.byteLength) {
      const nameOffset = offset + (png ? 4 : 0);
      const name = String.fromCharCode(...data.subarray(nameOffset, nameOffset + 4));
      const size = view.getUint32(offset + (png ? 0 : 4), !png);
      const next = offset + (png ? 12 : 8 + (size % 2)) + size;
      if (next > bytes.byteLength || ['acTL', 'ANIM', 'ANMF'].includes(name)) {
        throw new Error('静止画のファイル構造を確認できません。');
      }
      offset = next;
    }
    if (offset !== bytes.byteLength) throw new Error('画像の末尾が不正です。');
  }
  return { format, width, height };
}

export function inspectMp4(bytes: ArrayBuffer) {
  checkSize(bytes.byteLength, trailerLimit, 'MP4');
  const parser = createFile(false);
  let movie: Movie | undefined;
  let failed = false;
  parser.onError = () => { failed = true; };
  parser.onReady = (info) => { movie = info; };
  parser.appendBuffer(MP4BoxBuffer.fromArrayBuffer(bytes, 0));
  parser.flush();
  const video = movie?.videoTracks[0];
  const audio = movie?.audioTracks[0];
  const duration = (movie?.duration ?? 0) / (movie?.timescale ?? 0);
  const last = parser.boxes.at(-1);
  const ranges = parser.boxes.flatMap(({ type, start, size, hdr_size }) =>
    type === 'mdat' && start !== undefined && hdr_size !== undefined
      ? [{ start: start + hdr_size, end: start + size }] : []);
  if (failed || !movie?.isProgressive || movie.isFragmented || parser.boxes[0]?.type !== 'ftyp'
    || last?.start === undefined || last.start + last.size !== bytes.byteLength
    || movie.tracks.length !== 2 || !video || !audio
    || !/^avc1\.[0-9a-f]{6}$/i.test(video.codec) || audio.codec !== 'mp4a.40.2'
    || !video.video || video.video.width < 1 || video.video.height < 1
    || Math.max(video.video.width, video.video.height) > 1920
    || Math.min(video.video.width, video.video.height) > 1080
    || !Number.isFinite(duration) || duration <= 0 || duration > trailerDurationLimit
    || ![video, audio].every((track) => {
      const samples = parser.getTrackSamplesInfo(track.id);
      return !!samples?.length && samples.every(({ offset, size }) =>
        size > 0 && ranges.some(({ start, end }) => offset >= start && offset + size <= end && end <= bytes.byteLength));
    })) {
    throw new Error('MP4 は fast start、H.264 / AAC-LC、最大 1080p・10 分の動画を指定してください。');
  }
  return { durationSeconds: Math.ceil(duration), duration };
}

export function inspectVtt(bytes: ArrayBuffer, duration: number) {
  checkSize(bytes.byteLength, captionLimit, 'VTT');
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n').trimEnd();
  const error = () => new Error('字幕は UTF-8 の WebVTT で、動画の範囲内の時刻と本文を指定してください。');
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(source)) throw error();
  const [header, ...blocks] = source.split(/\n[\t ]*\n+/);
  if (!/^WEBVTT(?:[ \t][^\n]*)?$/.test(header ?? '') || blocks.length === 0) throw error();
  const timestamp = '(?:(\\d{2}):)?([0-5]\\d):([0-5]\\d)\\.(\\d{3})';
  const timing = new RegExp(`^${timestamp}[ \\t]+-->[ \\t]+${timestamp}$`);
  const time = ([hours, minutes, seconds, ms]: string[]) =>
    Number(hours || 0) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(ms) / 1000;
  let previous = -1;
  for (const block of blocks) {
    const lines = block.split('\n');
    if (!lines[0]?.includes('-->')) lines.shift();
    const match = timing.exec(lines.shift() ?? '');
    if (!match || !lines.some(line => line.trim()) || lines.some(line => /[<>]|-->/.test(line))) throw error();
    const start = time(match.slice(1, 5));
    const end = time(match.slice(5, 9));
    if (start < previous || end <= start || end > duration + 0.001) throw error();
    previous = start;
  }
}
