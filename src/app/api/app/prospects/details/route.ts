import { aiReady } from '@/lib/server/ai';
import { fail, hideContacts, isSuppressed, json, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { mtkCrmOn } from '@/lib/server/mtk-crm';
import { decryptText } from '@/lib/server/secretbox';
import { linkTo } from '@/lib/server/site';
import type { Audit, ConceptRow, Connection, Delivery, DraftRow, Note, Prospect, ProspectDetails, Review, Task } from '@/lib/types';
import { uuid } from '@/lib/validate';

/** Everything about one prospect, for its page. */
export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => {
    const id = uuid(new URL(req.url).searchParams.get('id'));
    if (!id) return fail('Choose a prospect.');
    const db = tenantDb(s.tenantId);
    const mine = { prospect_id: `eq.${id}`, order: 'created_at.desc' };
    const [prospect, audits, reviews, deliveries, connections, drafts, concepts, notes, tasks, proposals, people, suppressed, tagNames] = await Promise.all([
      db.one<Prospect>('prospects', { id: `eq.${id}`, select: '*,imports(source_name,source_kind,rights_until)' }),
      db.select<Audit>('audits', { ...mine, limit: 5, status: 'neq.cancelled', select: 'id,status,outcome,final_url,note,findings,pages,looks,searches,created_at,finished_at' }),
      db.select<Review>('reviews', { ...mine, limit: 20, select: 'id,decision,reason,note,opportunity,country,created_at,prospect_id,members(name)' }),
      db.select<Delivery>('deliveries', { ...mine, select: 'id,connection_id,status,message,created_at,sent_at' }),
      db.select<Pick<Connection, 'id' | 'kind' | 'name'>>('connections', { select: 'id,kind,name', order: 'created_at.asc' }),
      db.select<DraftRow>('drafts', { ...mine, limit: 5, select: 'id,content,evidence,created_at' }),
      db.select<Omit<ConceptRow, 'url'> & { token_enc: string }>('concepts', { ...mine, limit: 10, select: 'id,content,views,expires_at,revoked_at,created_at,token_enc' }),
      db.select<Note>('notes', { ...mine, limit: 100, select: 'id,body,member_id,created_at' }),
      db.select<Task>('tasks', { ...mine, limit: 100, select: 'id,prospect_id,title,due_on,assigned_to,done_at,created_at' }),
      db.select<ProspectDetails['proposals'][number]>('proposals', { prospect_id: `eq.${id}`, order: 'updated_at.desc', limit: 20, select: 'id,content,state,updated_at' }),
      db.select<ProspectDetails['people'][number]>('members', { select: 'id,name,active', order: 'name.asc' }),
      isSuppressed(s, id),
      db.rpc<string[]>('tag_names'),
    ]);
    if (!prospect) return fail('That prospect was not found.', 404);
    const audit = audits.find((a) => a.status !== 'queued') ?? null;
    const details: ProspectDetails = {
      prospect: suppressed ? (await hideContacts(s, [prospect]))[0] : prospect,
      // Old checks and drafts name the website and phone too.
      audit: audit && suppressed ? { ...audit, final_url: null, note: null, findings: [], pages: [], looks: [], searches: [] } : audit,
      checking: audits.some((a) => a.status === 'queued'),
      reviews,
      deliveries,
      connections,
      mtkCrmOn: mtkCrmOn(),
      drafts: suppressed ? [] : drafts,
      concepts: concepts.map(({ token_enc, ...c }) => {
        const token = c.revoked_at || new Date(c.expires_at).getTime() < Date.now() ? null : decryptText(token_enc);
        return { ...c, url: token ? linkTo(`/c/${token}`) : null };
      }),
      aiReady: aiReady(),
      notes,
      tasks,
      proposals,
      people,
      suppressed,
      tagNames,
    };
    return json(details);
  });
}
