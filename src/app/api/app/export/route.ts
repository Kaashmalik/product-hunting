import { csvLine } from '@/lib/csv';
import { withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { PROSPECT_STATUSES, type Prospect } from '@/lib/types';
import { oneOf } from '@/lib/validate';

export const maxDuration = 60;

/** All prospects, or one ?status=, as a CSV for any other CRM. Works whatever the plan status. */
export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => {
    const status = oneOf(new URL(req.url).searchParams.get('status'), PROSPECT_STATUSES);
    const rows = await tenantDb(s.tenantId).selectAll<Prospect>('prospects', { ...(status ? { status: `eq.${status}` } : {}), select: '*,imports(source_name,source_kind)' });
    const lines = rows.map((p) =>
      csvLine([p.name, p.website, p.phone_e164, p.email, p.industry, p.address, p.city, p.region, p.country, p.status, p.outcome, p.opportunity, p.confidence, p.score_detail?.reasons.join(' '), p.audited_at?.slice(0, 10), p.tags.join('; '), p.crm_stage, p.created_at.slice(0, 10), p.imports?.source_name, p.imports?.source_kind === 'openstreetmap' ? '© OpenStreetMap contributors, ODbL' : '']),
    );
    await audit(s.tenantId, s.memberId, 'prospects.exported', undefined, { count: rows.length });
    const csv = ['name,website,phone,email,industry,address,city,region,country,status,outcome,score,confidence,why,checked_on,tags,crm_stage,added_on,source,licence', ...lines].join('\r\n');
    return new Response(`\uFEFF${csv}`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="prospects-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' } });
  });
}
