/** Where emailed links point: the configured address, else this deployment's own (set by Vercel). Never Raagam's site. */
export const DEFAULT_SITE_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : "http://localhost:3000";
