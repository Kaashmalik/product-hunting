'use client';

import { useState } from 'react';
import { OUTCOME_LABELS, when } from '@/components/prospects/labels';
import { Button, Card, Field, Input, Select } from '@/components/ui';
import { CRM_SAID_NO } from '@/lib/crm-events';
import { CRM_STAGES } from '@/lib/crm-events';
import { OUTCOMES, REVIEW_REASONS, type ProspectDetails } from '@/lib/types';

export type Act = (path: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', json: unknown) => Promise<boolean>;

/** Accept or reject with a reason, then what came of it. */
export function DecisionCard({ d, canEdit, act, onDecided }: { d: ProspectDetails; canEdit: boolean; act: Act; onDecided?: () => void }) {
  const [decision, setDecision] = useState<'accept' | 'reject'>(d.suppressed ? 'reject' : 'accept');
  const [busy, setBusy] = useState(false);
  const [reopening, setReopening] = useState(false);
  const p = d.prospect;
  const reasons = REVIEW_REASONS as Record<string, Record<string, string>>;
  const decided = p.status === 'qualified' || p.status === 'rejected';

  async function submit(form: HTMLFormElement, run: (values: Record<string, FormDataEntryValue>) => Promise<boolean>) {
    setBusy(true);
    const ok = await run(Object.fromEntries(new FormData(form)));
    setBusy(false);
    return ok;
  }

  return (
    <Card title={decided ? (p.status === 'qualified' ? 'Accepted' : 'Rejected') : 'Your decision'}>
      <div className="space-y-4">
        {d.suppressed && <p className="rounded-lg bg-attention-soft px-3 py-2 text-sm text-attention">They asked not to be contacted. This cannot be undone, and it stays true if they are imported again.</p>}
        {canEdit && !decided && (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await submit(e.currentTarget, (v) => act('/api/app/reviews', 'POST', { prospectId: p.id, decision, ...v }))) onDecided?.();
            }}
          >
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Decision">
              <Button className={decision === 'accept' ? '!border-brand !bg-brand-soft !text-brand' : ''} aria-pressed={decision === 'accept'} disabled={d.suppressed} onClick={() => setDecision('accept')}>
                Accept
              </Button>
              <Button className={decision === 'reject' ? '!border-attention !bg-attention-soft !text-attention' : ''} aria-pressed={decision === 'reject'} onClick={() => setDecision('reject')}>
                Reject
              </Button>
            </div>
            <Field label="Why?">
              <Select name="reason" key={decision} required defaultValue="">
                <option value="" disabled>
                  Choose a reason
                </option>
                {Object.entries(REVIEW_REASONS[decision]).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Note (optional)">
              <Input name="note" maxLength={500} />
            </Field>
            <Button type="submit" tone={decision === 'accept' ? 'primary' : 'danger'} disabled={busy} className="w-full">
              {busy ? 'Saving…' : decision === 'accept' ? 'Accept this prospect' : 'Reject this prospect'}
            </Button>
          </form>
        )}
        {p.status === 'qualified' &&
          (p.crm_stage ? (
            <p className="text-sm">
              <strong>{CRM_STAGES[p.crm_stage].label}</strong> according to your CRM{p.crm_stage_at && ` on ${when(p.crm_stage_at)}`}. Change it there and it follows here.
            </p>
          ) : (
            <Field label="What happened next?" hint="Results use this to show what wins work.">
              <Select value={p.outcome} disabled={!canEdit} onChange={(e) => act('/api/app/prospects', 'PATCH', { id: p.id, outcome: e.target.value })}>
                {OUTCOMES.map((o) => (
                  <option key={o} value={o}>
                    {OUTCOME_LABELS[o]}
                  </option>
                ))}
              </Select>
            </Field>
          ))}
        {canEdit && decided && !d.suppressed && (
          reopening ? (
            <form
              className="space-y-3 border-t border-line pt-3"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await submit(e.currentTarget, (v) => act('/api/app/prospects', 'PATCH', { id: p.id, status: 'review', ...v }))) setReopening(false);
              }}
            >
              <Field label="Why open it again?" hint="Kept as a note on this prospect.">
                <Input name="reason" required minLength={3} maxLength={500} autoFocus />
              </Field>
              <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={busy}>
                  Open again
                </Button>
                <Button size="sm" tone="ghost" onClick={() => setReopening(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <Button size="sm" onClick={() => setReopening(true)}>
              Change this decision
            </Button>
          )
        )}
        {d.reviews.length > 0 && (
          <ul className="space-y-2 border-t border-line pt-3 text-xs text-fg-muted">
            {d.reviews.map((r) => (
              <li key={r.id}>
                <strong>{r.decision === 'accept' ? 'Accepted' : 'Rejected'}</strong> by {r.members?.name ?? (r.note === CRM_SAID_NO ? 'your CRM' : 'a former member')} on {when(r.created_at)}: {reasons[r.decision][r.reason] ?? r.reason}
                {r.note && `. “${r.note}”`}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
