'use client';

import Link from 'next/link';
import type { Company } from '@/components/staff/Companies';
import { num, Stat, usd, useStaff, Waiting } from '@/components/staff/parts';
import { Card, UsageBar } from '@/components/ui';

type Usage = {
  ai: { model: string; calls: number; failed: number; usd: number; input_tokens: number; output_tokens: number }[];
  searches: { run: number; failed: number; found: number };
  checks: { done: number; failed: number; waiting: number };
  emails: { sent: number; failed: number };
  sends: { sent: number; failed: number };
  companies: Company[];
  aiMonthCapUsd: number;
};

/** This month, from the first day in UTC. */
export default function Usage() {
  const { data: u, error, load } = useStaff<Usage>('/api/platform/usage');
  if (!u) return <Waiting error={error} load={load} />;
  const spent = u.ai.reduce((n, m) => n + Number(m.usd), 0);
  const companies = [...u.companies].sort((a, b) => b.aiMonthUsd - a.aiMonthUsd || b.checksMonth - a.checksMonth);
  const head = 'px-3 py-2 text-end font-medium';
  const cell = 'px-3 py-2 text-end tabular-nums';
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="OpenStreetMap searches" value={num(u.searches.run)} note={`${num(u.searches.found)} businesses found, ${u.searches.failed} failed`} />
        <Stat label="Website checks" value={num(u.checks.done)} note={`${u.checks.failed} failed, ${u.checks.waiting} waiting`} />
        <Stat label="Emails to users" value={num(u.emails.sent)} note={`${u.emails.failed} failed`} bad={u.emails.failed > 0} />
        <Stat label="CRM sends" value={num(u.sends.sent)} note={`${u.sends.failed} failed`} />
      </div>
      <Card title="AI">
        <UsageBar label="Spending, everyone together" used={spent * 100} limit={u.aiMonthCapUsd * 100} text={`${usd(spent)} of ${usd(u.aiMonthCapUsd)}`} />
        {u.ai.length > 0 && (
          <ul className="mt-4 space-y-1 text-sm text-fg-muted">
            {u.ai.map((m) => (
              <li key={m.model}>
                {m.model}: {num(m.calls)} calls, {m.failed} failed, {num(m.input_tokens)} tokens in and {num(m.output_tokens)} out, {usd(m.usd)}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Per company">
        {companies.length ? (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Use per company">
            <table className="w-full min-w-[36rem] text-sm">
              <thead className="text-xs text-fg-subtle">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">Company</th>
                  <th className={head}>AI</th>
                  <th className={head}>Drafts</th>
                  <th className={head}>Checks</th>
                  <th className={head}>Searches</th>
                  <th className={head}>CRM sends</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {companies.map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2">
                      <Link href={`/staff/companies/${c.id}`} className="font-medium text-brand underline-offset-2 hover:underline">
                        {c.name}
                      </Link>
                    </td>
                    <td className={cell}>{usd(c.aiMonthUsd)}</td>
                    <td className={cell}>{num(c.draftsMonth)}</td>
                    <td className={cell}>{num(c.checksMonth)}</td>
                    <td className={cell}>{num(c.searchesMonth)}</td>
                    <td className={cell}>{num(c.sendsMonth)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-fg-muted">No companies yet.</p>
        )}
      </Card>
    </div>
  );
}
