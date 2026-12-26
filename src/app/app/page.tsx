import Link from 'next/link';
import WeeksChart from '@/components/overview/WeeksChart';
import { ButtonLink, Card, Empty, PageHeader, UsageBar } from '@/components/ui';
import { limitsFor } from '@/lib/plans';
import { can } from '@/lib/roles';
import { tenantDb } from '@/lib/server/db';
import { needsTwoStep, requirePageSession } from '@/lib/server/session';
import type { Overview } from '@/lib/types';

const PERIODS = [7, 30, 90] as const;
const dollars = (n: number) => `$${n.toFixed(2)}`;

/** What needs doing today, what the team did lately, and how much of the plan is used. */
export default async function OverviewPage({ searchParams }: { searchParams: Promise<{ days?: string; denied?: string }> }) {
  const s = await requirePageSession();
  if (needsTwoStep(s)) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
        <Card>
          <Empty
            title="One more step before you start"
            action={
              <ButtonLink href="/app/account?setup=1" tone="primary">
                Turn on two-step sign-in
              </ButtonLink>
            }
          >
            {s.tenant.name} asks everyone to use two-step sign-in. It takes about a minute with an authenticator app.
          </Empty>
        </Card>
      </div>
    );
  }
  const asked = await searchParams;
  const days = PERIODS.find((d) => String(d) === asked.days) ?? 30;
  const db = tenantDb(s.tenantId);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: s.tenant.timezone }).format(new Date());
  const [o, late, failedRuns] = await Promise.all([
    db.rpc<Overview>('overview', { p_days: days }),
    db.count('tasks', { done_at: 'is.null', due_on: `lte.${today}`, assigned_to: `eq.${s.memberId}` }),
    db.count('runs', { kind: 'eq.search', state: 'eq.failed', created_at: `gte.${new Date(new Date().getTime() - 7 * 86_400_000).toISOString()}` }),
  ]);
  const canEdit = can(s.role, 'prospects.write');
  const manage = can(s.role, 'settings.manage');
  const plan = limitsFor(s.tenant);
  const count = (n: number, one: string, many: string) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

  const todo = [
    s.tenant.plan_status === 'suspended' && { text: 'MTK has paused this account, so new work cannot start. Contact MTK support', href: '/app/billing', act: 'See billing', show: can(s.role, 'billing.read') },
    s.tenant.plan_status === 'past_due' && { text: 'An invoice is overdue, so new checks, drafts and sends are paused', href: '/app/billing', act: 'See billing', show: can(s.role, 'billing.read') },
    s.tenant.plan_status === 'pending' && { text: 'New work starts when MTK has confirmed your first payment', href: '/app/billing', act: 'See billing', show: can(s.role, 'billing.read') },
    s.tenant.plan_status === 'grace' && { text: 'Your next term is not paid yet. New work stops a week after the last one ended', href: '/app/billing', act: 'See billing', show: can(s.role, 'billing.read') },
    s.tenant.plan_status === 'expired' && { text: 'Your subscription has ended, so new checks, drafts and sends are paused', href: '/app/billing', act: 'See billing', show: can(s.role, 'billing.read') },
    o.toReview > 0 && { text: `${count(o.toReview, 'prospect is', 'prospects are')} waiting for a decision`, href: '/app/review', act: 'Review', show: canEdit },
    late > 0 && { text: `${count(late, 'task of yours is', 'tasks of yours are')} due`, href: '/app/tasks', act: 'Open tasks', show: true },
    o.proposalsWaiting > 0 && { text: `${count(o.proposalsWaiting, 'proposal is', 'proposals are')} waiting for approval`, href: '/app/proposals', act: 'Open proposals', show: can(s.role, 'proposals.approve') },
    o.sendsFailed > 0 && { text: `${count(o.sendsFailed, 'send', 'sends')} to your CRM failed`, href: '/app/sends', act: 'See why', show: canEdit },
    failedRuns > 0 && { text: `${count(failedRuns, 'search', 'searches')} failed this week`, href: '/app/runs', act: 'See why', show: canEdit },
    o.total > 0 && o.offers === 0 && { text: 'You have not said what you sell, so fit is unknown and drafts are off', href: '/app/offers', act: 'Add an offer', show: manage },
    o.unchecked > 0 && { text: `${count(o.unchecked, 'prospect has', 'prospects have')} not been checked`, href: '/app/prospects', act: 'Open prospects', show: canEdit },
    manage && !s.totpEnabled && { text: 'Your account has no two-step sign-in, and it can change company settings', href: '/app/account', act: 'Turn it on', show: true },
  ].filter((t) => t && t.show) as { text: string; href: string; act: string }[];

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <PageHeader
        title="Overview"
        actions={
          canEdit && (
            <ButtonLink href="/app/prospects/import" tone={o.total ? 'secondary' : 'primary'}>
              Add prospects
            </ButtonLink>
          )
        }
      />
      {asked.denied && (
        <p role="alert" className="rounded-lg bg-attention-soft px-3 py-2 text-sm text-attention">
          Your role cannot open that page. Ask the owner or an admin.
        </p>
      )}
      {o.total === 0 ? (
        <FirstSteps canEdit={canEdit} manage={manage} offers={o.offers} />
      ) : (
        <>
          <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
            <Card title="Needs your attention">
              {todo.length === 0 ? (
                <p className="text-sm text-fg-muted">Nothing right now. Add more prospects to keep the queue full.</p>
              ) : (
                <ul className="-my-2 divide-y divide-line">
                  {todo.map((t) => (
                    <li key={t.text} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                      <span>{t.text}</span>
                      <ButtonLink size="sm" href={t.href}>
                        {t.act}
                      </ButtonLink>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="Used this month">
              <div className="space-y-4">
                <UsageBar label="Website checks" used={o.checksMonth} limit={plan.audits} text={`${o.checksMonth.toLocaleString('en')} of ${plan.audits.toLocaleString('en')}`} />
                <UsageBar label="AI spending" used={o.aiMonthMicros / 10_000} limit={s.tenant.ai_monthly_cents} text={`${dollars(o.aiMonthMicros / 1_000_000)} of ${dollars(s.tenant.ai_monthly_cents / 100)}`} />
              </div>
            </Card>
          </div>
          <section aria-labelledby="lately">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 id="lately" className="text-lg font-semibold">
                What your team did
              </h2>
              <nav aria-label="Period" className="flex rounded-lg border border-line bg-elevated p-0.5 text-sm">
                {PERIODS.map((d) => (
                  <Link key={d} href={`/app?days=${d}`} scroll={false} aria-current={d === days ? 'true' : undefined} className={`rounded-md px-3 py-1.5 ${d === days ? 'bg-muted font-medium' : 'text-fg-muted hover:text-fg'}`}>
                    {d} days
                  </Link>
                ))}
              </nav>
            </div>
            <div className="rounded-xl border border-line bg-elevated">
              <dl className="grid grid-cols-2 border-b border-line lg:grid-cols-4">
                {(
                  [
                    ['Added', o.added, 'New prospects in your list'],
                    ['Websites checked', o.checked, 'Prospects with a finished check'],
                    ['Decided', o.reviewed, 'Prospects accepted or rejected'],
                    ['Accepted', o.accepted, o.reviewed ? `${Math.round((o.accepted / o.reviewed) * 100)}% of those decided` : 'Nothing decided yet'],
                  ] as const
                ).map(([label, n, note]) => (
                  <div key={label} className="p-4 sm:p-5">
                    <dt className="text-sm text-fg-muted">{label}</dt>
                    <dd className="mt-1 font-display text-3xl font-bold">{n.toLocaleString('en')}</dd>
                    <dd className="mt-1 text-xs text-fg-subtle">{note}</dd>
                  </div>
                ))}
              </dl>
              <div className="p-4 sm:p-5">
                <h3 className="mb-2 text-sm font-semibold">The last 12 weeks</h3>
                <WeeksChart weeks={o.weeks} />
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function FirstSteps({ canEdit, manage, offers }: { canEdit: boolean; manage: boolean; offers: number }) {
  if (!canEdit) {
    return (
      <Card>
        <Empty title="Nothing here yet">Your team has not added any prospects.</Empty>
      </Card>
    );
  }
  const steps = [
    ...(manage ? [{ title: 'Say what you sell', text: 'Scores use it to judge fit, and drafts may only offer something from it.', href: '/app/offers', act: offers ? 'Change offers' : 'Add an offer', done: offers > 0 }] : []),
    { title: 'Add businesses', text: 'Search a city for a trade, or import a CSV file. You see everything before it is saved.', href: '/app/prospects/import', act: 'Add prospects', done: false },
    { title: 'Check and decide', text: 'We open each website, and you accept or reject on what was found.', href: '/app/review', act: 'Open the queue', done: false },
  ];
  const next = steps.findIndex((x) => !x.done);
  return (
    <Card title="Start here">
      <ol className="-my-2 divide-y divide-line">
        {steps.map((x, i) => (
          <li key={x.title} className="flex flex-wrap items-center gap-4 py-4">
            <span className={`grid size-8 shrink-0 place-items-center rounded-full font-display text-sm font-bold ${i === next ? 'bg-cta text-on-cta' : 'bg-muted text-fg-muted'}`}>{i + 1}</span>
            <span className="min-w-48 flex-1">
              <span className="block font-medium">
                {x.title}
                {x.done && ' (done)'}
              </span>
              <span className="text-sm text-fg-muted">{x.text}</span>
            </span>
            <ButtonLink href={x.href} tone={i === next ? 'primary' : 'secondary'}>
              {x.act}
            </ButtonLink>
          </li>
        ))}
      </ol>
    </Card>
  );
}
