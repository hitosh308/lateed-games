import type { Language } from '../../i18n';
import type { Trailer } from '../shared/trailer';

type TrailerRegistration = Omit<Trailer, 'poster' | 'description'> & {
  posterAsset: string;
  webApprovalRef: string;
  description?: Partial<Record<Language, string>>;
};

// Entries require Web approval for the trailer and an approved videoPoster asset.
export const trailerRegistrations: Readonly<Partial<Record<string, TrailerRegistration>>> = {};
