// Netlify Function: the Discogs price proxy (../../index.mjs) at /search and /stats/<id>.
// DISCOGS_KEY and DISCOGS_SECRET are Netlify environment variables marked secret.
import { handle } from '../../index.mjs';

export default async (request) => {
  const env = { DISCOGS_KEY: Netlify.env.get('DISCOGS_KEY'), DISCOGS_SECRET: Netlify.env.get('DISCOGS_SECRET'),
    ALLOWED_ORIGINS: Netlify.env.get('ALLOWED_ORIGINS') };
  return handle(request, env, { cache: null });
};

export const config = { path: ['/search', '/stats/*'] };
