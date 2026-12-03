// Opt in locally when another backend already runs workers for this Atlas database.
export const isAtlasStartupProtected = () =>
  process.env.NODE_ENV !== 'production' && process.env.RENDER !== 'true'
  && process.env.LOCAL_ATLAS_SAFE_START === 'true';
