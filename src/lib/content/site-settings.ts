import type { MediaItem, Settings } from './schema.ts';

export const siteAssetLabels = {
  homeLogo: 'トップ用ロゴ',
  footerLogo: 'フッター用ロゴ',
  favicon: 'ファビコン',
  defaultOgImage: 'サイト共通 OGP 画像',
};

export type SiteAssetField = keyof typeof siteAssetLabels;
const siteAssetFields = Object.keys(siteAssetLabels) as SiteAssetField[];

export function isLogoOriginal(width: number, height: number) {
  return width === 1700 && height === 1050;
}

export function isFaviconPng(format: string, width: number, height: number) {
  return format === 'png' && width === height;
}

export function canUseSiteAsset(field: SiteAssetField, asset: MediaItem) {
  if (!asset.githubApproved || !asset.webApproved) return false;
  if (field === 'favicon') {
    return asset.kind === 'favicon' && isFaviconPng(asset.path.split('.').at(-1) ?? '', asset.width, asset.height);
  }
  if (field === 'defaultOgImage') return asset.kind !== 'favicon';
  return asset.kind === 'logo' && isLogoOriginal(asset.width, asset.height);
}

export function invalidSiteAsset(settings: Settings, assets: ReadonlyMap<string, MediaItem>) {
  for (const field of siteAssetFields) {
    const id = settings[field];
    if (id === undefined) continue;
    const asset = assets.get(id);
    if (!asset || !canUseSiteAsset(field, asset)) return { field, id };
  }
}
