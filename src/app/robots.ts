import type { MetadataRoute } from 'next';

/** Only the public pages may be listed. Concept pages also carry noindex. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', allow: '/', disallow: ['/app', '/api', '/c/', '/invite'] } };
}
