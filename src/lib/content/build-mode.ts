import { isIsoDate } from './schema.ts';

export type BuildMode = 'preview' | 'release';
export type BuildOptions = { mode: BuildMode; today: string };

export function readBuildMode(value: string | undefined): BuildMode {
  if (value === undefined || value === 'preview') return 'preview';
  if (value === 'release') return 'release';
  throw new Error('SITE_BUILD_MODE must be preview or release');
}

export function readBuildOptions(env: NodeJS.ProcessEnv = process.env, now = new Date()): BuildOptions {
  const mode = readBuildMode(env.SITE_BUILD_MODE);
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const partsByType = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const today = env.SITE_BUILD_DATE ?? `${partsByType.year}-${partsByType.month}-${partsByType.day}`;
  if (!isIsoDate(today)) throw new Error('SITE_BUILD_DATE must be a valid YYYY-MM-DD date in JST');
  return { mode, today };
}

export function requirePreview(mode: BuildMode) {
  if (mode === 'release') {
    throw new Error('Release is closed (WEB-007B): placeholder routes and WEB-012 publication gates are pending.');
  }
}
