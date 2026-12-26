import { fail, hideContacts, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { scoreAgain } from '@/lib/server/scoring';
import type { Prospect } from '@/lib/types';
import { uuid } from '@/lib/validate';

type Keys = Prospect & { name_key: string };
const SHOWN = 'id,name,website,phone_e164,email,city,status,created_at';

/** Other prospects with the same phone, website or name. Only suggestions: branches of one business are fine as they are. */
export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => {
    const id = uuid(new URL(req.url).searchParams.get('id'));
    const db = tenantDb(s.tenantId);
    const p = id ? await db.one<Keys>('prospects', { id: `eq.${id}` }) : null;
    if (!p) return fail('That prospect was not found.', 404);
    const same = await Promise.all(
      ([['phone_e164', p.phone_e164], ['domain', p.domain], ['name_key', p.name_key]] as const).map(([key, value]) => (value ? db.select<Prospect>('prospects', { [key]: `eq.${value}`, id: `neq.${id}`, select: SHOWN, limit: 10 }) : [])),
    );
    return json({ similar: await hideContacts(s, [...new Map(same.flat().map((x) => [x.id, x])).values()].slice(0, 10)) });
  });
}

/** Folds `drop` into `keep`. Cannot be undone, so it needs the right to delete. */
export function POST(req: Request) {
  return withMember(req, 'prospects.delete', async (s) => {
    const body = await readJson(req);
    const [keep, drop] = [uuid(body.keep), uuid(body.drop)];
    if (!keep || !drop || keep === drop) return fail('Choose two different prospects.');
    const db = tenantDb(s.tenantId);
    const found = await db.one<Prospect>('prospects', { id: `eq.${drop}`, select: `${SHOWN},website_note` });
    const unread = found?.website_note;
    const [gone] = found ? await hideContacts(s, [found]) : [];
    if (!gone || !(await db.rpc<boolean>('merge_prospects', { p_keep: keep, p_drop: drop }))) return fail('One of those prospects was not found.', 404);
    // An unreadable website on the record that went still means there may be one.
    if (unread) await db.update('prospects', { id: `eq.${keep}`, website: 'is.null', website_note: 'is.null' }, { website_note: unread });
    await scoreAgain(s.tenantId, keep);
    // What was folded in stays readable in the activity log.
    await audit(s.tenantId, s.memberId, 'prospect.merged', keep, { name: gone.name, website: gone.website, phone: gone.phone_e164, city: gone.city });
    return json({ ok: true });
  });
}
