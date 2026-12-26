import { csvLine } from '@/lib/csv';
import { fail, suppressedIds, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit, rateLimited } from '@/lib/server/ops';
import { canExport } from '@/lib/roles';
import { PROSPECT_STATUSES, type Prospect } from '@/lib/types';
import { oneOf } from '@/lib/validate';

export const maxDuration = 60;

/**
 * All prospects, or one ?status=, as a CSV for any other CRM. Works whatever the plan status.
 * For owners, admins and members they allow. Businesses that asked not to be contacted keep their row, marked and without any way to reach them.
 */
export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => {
    if (!canExport(s)) {
      await audit(s.tenantId, s.memberId, 'prospects.export_refused');
      return fail('You cannot export prospects. Ask the owner or an admin to allow it.', 403);
    }
    // Each export reads the whole list into memory.
    if (await rateLimited(`export:${s.tenantId}`, 60 * 60_000, 20)) return fail('Too many exports this hour. Wait a while and try again.', 429);
    const status = oneOf(new URL(req.url).searchParams.get('status'), PROSPECT_STATUSES);
    const rows = await tenantDb(s.tenantId).selectAll<Prospect>('prospects', { ...(status ? { status: `eq.${status}` } : {}), select: '*,imports(source_name,source_kind)' });
    // Asked after the rows were read, so a request made meanwhile counts.
    const closed = await suppressedIds(s);
    const reach = <T>(p: Prospect, value: T) => (closed.has(p.id) ? null : value);
    const lines = rows.map((p) =>
      csvLine([p.name, reach(p, p.website), reach(p, p.phone_e164), reach(p, p.email), p.industry, reach(p, p.address), p.city, p.region, p.country, p.status, p.outcome, p.opportunity, p.confidence, p.score_detail?.reasons.join(' '), p.audited_at?.slice(0, 10), p.tags.join('; '), p.crm_stage, p.created_at.slice(0, 10), p.imports?.source_name, p.imports?.source_kind === 'openstreetmap' ? '© OpenStreetMap contributors, ODbL' : '', closed.has(p.id) ? 'yes' : '']),
    );
    await audit(s.tenantId, s.memberId, 'prospects.exported', undefined, { count: rows.length, do_not_contact: rows.filter((p) => closed.has(p.id)).length });
    const csv = ['name,website,phone,email,industry,address,city,region,country,status,outcome,score,confidence,why,checked_on,tags,crm_stage,added_on,source,licence,do_not_contact', ...lines].join('\r\n');
    return new Response(`\uFEFF${csv}`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="prospects-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' } });
  });
}
