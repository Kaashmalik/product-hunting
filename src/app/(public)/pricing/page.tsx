import type { Metadata } from 'next';
import { Contact } from '@/components/Contact';
import { PLAN_IDS, PLANS } from '@/lib/plans';

export const metadata: Metadata = { title: 'Plans · MTK Prospect AI' };

/** Limits only. The prices in plans.ts are proposals until the owner confirms them, so they are not shown here. */
export default function PricingPage() {
  const rows = [
    ['Website checks a month', 'audits'],
    ['AI drafts a month', 'drafts'],
    ['Team members', 'seats'],
  ] as const;
  return (
    <div className="mx-auto max-w-4xl px-6 py-10">
      <h1 className="text-3xl font-bold">Plans</h1>
      <p className="mt-3 max-w-2xl text-fg-muted">The pilot is free and by invitation. We agree a plan and its price with you in writing before anything is charged, and nothing turns into a paid plan by itself.</p>
      <div role="region" aria-label="Limits of each plan" tabIndex={0} className="relative mt-8 overflow-x-auto rounded-xl border border-line bg-elevated">
        <table className="w-full min-w-[34rem] text-sm">
          <thead>
            <tr className="border-b border-line">
              <td />
              {PLAN_IDS.map((id) => (
                <th key={id} scope="col" className="p-4 text-start font-display text-base font-semibold">
                  {PLANS[id].name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map(([label, key]) => (
              <tr key={key}>
                <th scope="row" className="p-4 text-start font-normal text-fg-muted">
                  {label}
                </th>
                {PLAN_IDS.map((id) => (
                  <td key={id} className="p-4 font-medium">
                    {PLANS[id][key].toLocaleString('en')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2 className="mt-10 text-lg font-semibold">In every plan</h2>
      <p className="mt-2 max-w-2xl text-fg-muted">Search, import, scores with reasons, proposals with approval, concept pages, CRM sends and CSV export. You set your own limit on AI spending. A plan is paid before each month or year. If a payment is late, new work pauses, and you can still read and export everything.</p>
      <p className="mt-6 text-fg-muted">
        <Contact lead="To ask about a plan, write to" />
      </p>
    </div>
  );
}
