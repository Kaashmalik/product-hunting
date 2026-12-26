'use client';

import type { Act } from '@/components/prospects/Decision';
import { AUDIT_LABELS, LOOK_LABELS, when } from '@/components/prospects/labels';
import { ScoreBar } from '@/components/prospects/ScoreBar';
import SearchForm from '@/components/prospects/SearchForm';
import { Button, Card, Chip } from '@/components/ui';
import { evidenceDate, isStale, SEARCH_PLACES, type Finding } from '@/lib/audit';
import { HIGH_SCORE } from '@/lib/score';
import type { Prospect, ProspectDetails } from '@/lib/types';

/** The score and the website check behind it. Used on the prospect page and in the review queue. */
export function ScoreCard({ p }: { p: Prospect }) {
  const s = p.score_detail;
  if (!s) {
    return (
      <Card title="Score">
        <p className="text-sm text-fg-muted">No score yet. Check the website first.</p>
      </Card>
    );
  }
  return (
    <Card title="Score">
      <div className="grid items-start gap-x-6 gap-y-4 sm:grid-cols-[auto_1fr]">
        <div>
          <p className={`font-display text-5xl font-bold ${p.opportunity !== null && p.opportunity >= HIGH_SCORE ? 'text-brand' : ''}`}>{p.opportunity ?? '?'}</p>
          <p className="mt-1 max-w-36 text-xs text-fg-muted">{p.opportunity === null ? 'Not enough evidence for a score.' : `Out of 100. We are ${p.confidence}% sure of it.`}</p>
        </div>
        <ScoreBar detail={s} labels />
      </div>
      {s.reasons.length > 0 && (
        <ul className="mt-4 list-disc space-y-1 ps-5 text-sm">
          {s.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {s.unknowns.length > 0 && <p className="mt-3 text-sm text-fg-muted">Not known: {s.unknowns.join('; ')}.</p>}
      <p className="mt-3 text-xs text-fg-subtle">Worked out by fixed rules, version {s.version}, not by AI. Their budget is never guessed, so it is not part of the score.</p>
    </Card>
  );
}

const TONE = { problem: 'attention', unknown: 'neutral', good: 'brand' } as const;
const WORD = { problem: 'Problem', unknown: 'Unknown', good: 'Fine' } as const;

export function WebsiteCard({ d, canEdit, act }: { d: ProspectDetails; canEdit: boolean; act: Act }) {
  const a = d.audit;
  const order = { problem: 0, unknown: 1, good: 2 };
  const findings: Finding[] = [...(a?.findings ?? [])].sort((x, y) => order[x.status] - order[y.status] || y.weight - x.weight);
  const [main, fine] = [findings.filter((f) => f.status !== 'good'), findings.filter((f) => f.status === 'good')];
  const checkedAt = a ? evidenceDate(a) : null;
  // After a merge or a new web address, the newest check may be about something else.
  const counts = a && a.id === d.prospect.audit_id;
  // Nothing was found or looked up: a person can search and write that down.
  const searchable = a && counts && a.status === 'done' && (a.outcome === 'unlisted' || a.outcome === 'no_website' || (a.outcome === 'unknown' && !d.prospect.website));
  const list = (items: Finding[]) => (
    <ul className="divide-y divide-line">
      {items.map((f) => (
        <li key={f.id} className="flex gap-3 py-2.5 text-sm">
          <span className="w-20 shrink-0">
            <Chip tone={TONE[f.status]}>{WORD[f.status]}</Chip>
          </span>
          <span className="min-w-0 break-words">
            <span className="font-medium">{f.label}.</span> <span className="text-fg-muted">{f.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
  return (
    <Card
      title="Website check"
      actions={
        canEdit && (
          <Button size="sm" disabled={d.checking} onClick={() => act('/api/app/audits', 'POST', { ids: [d.prospect.id] })}>
            {d.checking ? 'Checking…' : a ? 'Check again' : 'Check now'}
          </Button>
        )
      }
    >
      {!a || !checkedAt ? (
        <p className="text-sm text-fg-muted">{d.checking ? 'This takes up to a minute.' : 'Not checked yet.'}</p>
      ) : (
        <>
          <p className="text-sm">
            <strong>{a.outcome ? AUDIT_LABELS[a.outcome] : 'The check did not finish'}</strong> on {when(checkedAt)}. {a.note}
          </p>
          {a.looks.length > 0 && !['checked', 'insecure'].includes(a.outcome ?? '') && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer font-medium">What we tried</summary>
              <ul className="mt-1 space-y-1 text-fg-muted">
                {a.looks.map((l, i) => (
                  <li key={i} className="break-words">
                    {new Date(l.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}: {l.host}, {LOOK_LABELS[l.result] ?? `answered with ${l.result}`}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {a.searches.length > 0 && (
            <ul aria-label="Searches by people" className="mt-2 space-y-1 text-sm text-fg-muted">
              {a.searches.map((x) => (
                <li key={x.at} className="break-words">
                  {when(x.at)}, {d.people.find((m) => m.id === x.by)?.name ?? 'someone'}: {x.result === 'none' ? 'found none' : 'was not sure'} ({x.places.map((p) => SEARCH_PLACES[p].toLowerCase()).join(', ')}).{x.note && ` ${x.note}`}
                </li>
              ))}
            </ul>
          )}
          {searchable && canEdit && !d.checking && <SearchForm id={d.prospect.id} act={act} again={a.searches.length > 0} />}
          {!counts && a.status === 'done' && <p className="mt-2 rounded-lg bg-ai-soft px-3 py-2 text-sm text-ai">This check is about an earlier web address, so it does not count towards the score. Check again.</p>}
          {isStale(checkedAt) && <p className="mt-2 rounded-lg bg-ai-soft px-3 py-2 text-sm text-ai">This is over 90 days old. Check again before you rely on it.</p>}
          {main.length > 0 && <div className="mt-3">{list(main)}</div>}
          {fine.length > 0 && (
            <details className="mt-3 rounded-lg border border-line px-3">
              <summary className="cursor-pointer py-2 text-sm font-medium">
                {fine.length} {fine.length === 1 ? 'thing is' : 'things are'} fine
              </summary>
              {list(fine)}
            </details>
          )}
          {findings.length > 0 && (
            <p className="mt-3 break-words text-xs text-fg-subtle">
              From {a.pages.length > 1 ? `${a.pages.length} pages: ${a.pages.map((u) => new URL(u).pathname).join(', ')}` : 'one look at the home page'}. Check with your own eyes before you mention any of it.
            </p>
          )}
        </>
      )}
    </Card>
  );
}
