import { Card, PageHeader } from '@/components/ui';
import { tenantDb } from '@/lib/server/db';
import { requirePageSession } from '@/lib/server/session';

type Row = { id: number; actor: string; action: string; target: string | null; detail: Record<string, unknown> | null; at: string };

const describe = (detail: Record<string, unknown>) =>
  Object.entries(detail)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(', ')
    .slice(0, 160);

/** Who did what: imports, status changes, team and settings changes. Newest first. */
export default async function AuditPage() {
  const s = await requirePageSession('audit.read');
  const db = tenantDb(s.tenantId);
  const [rows, members] = await Promise.all([db.select<Row>('audit_log', { order: 'at.desc', limit: 300 }), db.select<{ id: string; name: string }>('members', { select: 'id,name' })]);
  const names = new Map(members.map((m) => [m.id, m.name]));
  const who = (actor: string) => (actor === 'system' ? 'System' : actor === 'staff' ? 'MTK support' : (names.get(actor) ?? 'Former member'));
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      <PageHeader title="Activity log" description="The last 300 actions in your workspace." />
      <Card>
        {rows.length === 0 ? (
          <p className="text-sm text-fg-muted">Nothing yet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap gap-x-3 py-2">
                <time className="w-40 shrink-0 text-xs tabular-nums text-fg-subtle" dateTime={r.at}>
                  {new Date(r.at).toLocaleString('en-GB', { timeZone: s.tenant.timezone, dateStyle: 'medium', timeStyle: 'short' })}
                </time>
                <span className="font-semibold">{who(r.actor)}</span>
                <span className="text-fg-muted">{r.action.replace(/[._]/g, ' ')}</span>
                {r.detail && <span className="truncate text-xs text-fg-subtle">{describe(r.detail)}</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
