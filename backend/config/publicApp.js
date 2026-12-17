export const PRODUCTION_APP_ORIGIN = 'https://autospf.site';

const legacyAppOrigins = new Set([
  'https://autospf.shop',
  'https://www.autospf.shop',
]);

export const canonicalizeProductionAppOrigin = (origin) =>
  legacyAppOrigins.has(origin) ? PRODUCTION_APP_ORIGIN : origin;

export const getPublicAppUrl = () => {
  const explicit = process.env.CLIENT_URL || process.env.FRONTEND_URL || process.env.PUBLIC_APP_URL;
  if (explicit) {
    const url = explicit.trim().replace(/\/$/, '');
    if (url) return process.env.NODE_ENV === 'production' ? canonicalizeProductionAppOrigin(url) : url;
  }

  if (process.env.NODE_ENV !== 'production') {
    const first = process.env.CORS_ORIGIN?.split(',')[0].trim();
    if (first && first !== '*') return first.replace(/\/$/, '');
  }

  return PRODUCTION_APP_ORIGIN;
};
