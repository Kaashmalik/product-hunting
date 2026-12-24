import { aiReady } from '@/lib/server/ai';
import { fail, json, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { decryptText } from '@/lib/server/secretbox';
import type { Audit, ConceptRow, Connection, Delivery, DraftRow, Prospect, ProspectDetails, Review } from '@/lib/types';
import { uuid } from '@/lib/validate';

/** Everything about one prospect, for its page. */
export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => {
    const id = uuid(new URL(req.url).searchParams.get('id'));
    if (!id) return fail('Choose a prospect.');
    const db = tenantDb(s.tenantId);
    const mine = { prospect_id: `eq.${id}`, order: 'created_at.desc' };
    const [prospect, audits, reviews, deliveries, connections, drafts, concepts] = await Promise.all([
      db.one<Prospect>('prospects', { id: `eq.${id}`, select: '*,imports(source_name,source_kind)' }),
      db.select<Audit>('audits', { ...mine, limit: 5, select: 'id,status,outcome,final_url,note,findings,created_at,finished_at' }),
      db.select<Review>('reviews', { ...mine, limit: 20, select: 'id,decision,reason,note,opportunity,country,created_at,prospect_id,members(name)' }),
      db.select<Delivery>('deliveries', { ...mine, select: 'id,connection_id,status,message,created_at,sent_at' }),
      db.select<Pick<Connection, 'id' | 'kind' | 'name'>>('connections', { select: 'id,kind,name', order: 'created_at.asc' }),
      db.select<DraftRow>('drafts', { ...mine, limit: 5, select: 'id,content,evidence,created_at' }),
      db.select<Omit<ConceptRow, 'url'> & { token_enc: string }>('concepts', { ...mine, limit: 10, select: 'id,content,views,expires_at,revoked_at,created_at,token_enc' }),
    ]);
    if (!prospect) return fail('That prospect was not found.', 404);
    const details: ProspectDetails = {
      prospect,
      audit: audits.find((a) => a.status !== 'queued') ?? null,
      checking: audits.some((a) => a.status === 'queued'),
      reviews,
      deliveries,
      connections,
      drafts,
      concepts: concepts.map(({ token_enc, ...c }) => {
        const token = c.revoked_at || new Date(c.expires_at).getTime() < Date.now() ? null : decryptText(token_enc);
        return { ...c, url: token ? `${new URL(req.url).origin}/c/${token}` : null };
      }),
      aiReady: aiReady(),
    };
    return json(details);
  });
}
