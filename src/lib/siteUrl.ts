/** Public origin of the site, without a trailing slash. */
export const siteUrl = (
  process.env.LUNORIS_SITE_URL ||
  process.env.NEXT_PUBLIC_SITE_URL ||
  // Vercel's own production domain (follows a custom domain once one is added), else the live alias.
  (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`) ||
  "https://lunoris-landing-main.vercel.app"
).replace(/\/+$/, "");
