import registrations from '../../content/media/trailers.json' with { type: 'json' };
import { trailerCatalogSchema } from '../../lib/content/schema.ts';

export const trailerRegistrations = trailerCatalogSchema.parse(registrations);
