import { SOCIAL_ONLY, withoutWebsite, type NoWebsite } from '@/lib/audit';
import type { tenantDb } from '@/lib/server/db';

/** What our own records say about a business without a website of its own, before anyone's search is counted. */
export async function withoutOwnWebsite(db: ReturnType<typeof tenantDb>, p: { id: string; website: string | null; website_note: string | null; email: string | null; name_key: string }): Promise<NoWebsite> {
  // An address we have, that leads to a social page.
  if (p.website) return SOCIAL_ONLY;
  const namesake = await db.one<{ domain: string }>('prospects', { name_key: `eq.${p.name_key}`, domain: 'not.is.null', id: `neq.${p.id}`, select: 'domain' });
  return withoutWebsite(p, namesake?.domain ?? null);
}
