'use client';

import { useState } from 'react';
import { when } from '@/components/prospects/labels';
import { api, Button, Card, Chip, ErrorText, Field, Input, Textarea } from '@/components/ui';
import { isStale } from '@/lib/audit';
import { messageText } from '@/lib/draft';
import type { DraftRow, ProspectDetails } from '@/lib/types';

/** The newest AI draft, each statement next to the evidence behind it. The person edits, copies and sends it themselves. */
export default function DraftCard({ d, canEdit, address, reload }: { d: ProspectDetails; canEdit: boolean; address: string | null; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draft = d.drafts[0];

  async function write() {
    setBusy(true);
    setError(null);
    try {
      await api('/api/app/drafts', { method: 'POST', json: { prospectId: d.prospect.id } });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="AI draft"
      actions={
        canEdit &&
        d.aiReady && (
          <Button size="sm" disabled={busy || !d.audit || isStale(d.audit.finished_at ?? d.audit.created_at)} onClick={write}>
            {busy ? 'Writing…' : draft ? 'Write a new one' : 'Write a draft'}
          </Button>
        )
      }
    >
      <ErrorText message={error} />
      {draft ? (
        <Shown key={draft.id} draft={draft} country={d.prospect.country} address={address} />
      ) : (
        <p className="text-sm text-fg-muted">{!d.aiReady ? 'AI drafts are not turned on yet.' : d.audit ? 'A first message and a short proposal, using only what the check found.' : d.checking ? 'Waiting for the website check.' : 'Check the website first, so the draft has evidence to use.'}</p>
      )}
    </Card>
  );
}

function Shown({ draft, country, address }: { draft: DraftRow; country: string | null; address: string | null }) {
  const { content: c, evidence } = draft;
  const footer = (country === 'US' || country === 'CA') && address ? `\n\n${address}\nReply "stop" and I will not write again.` : '';
  const [subject, setSubject] = useState(c.subject);
  const [message, setMessage] = useState(messageText(c) + footer);
  const [copied, setCopied] = useState(false);
  const proof = new Map(evidence.map((e) => [e.id, e.text]));
  const facts = [...c.message.filter((p) => p.evidence.length), ...c.proposal.items];
  return (
    <div className="space-y-4 text-sm">
      <p className="text-fg-muted">{c.summary}</p>
      <Field label="Subject">
        <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
      </Field>
      <Field label="Message" hint="Read it, change it, then send it yourself. Nothing is sent from here, and edits are not saved.">
        <Textarea value={message} rows={10} onChange={(e) => setMessage(e.target.value)} />
      </Field>
      <Button
        size="sm"
        onClick={async () => {
          await navigator.clipboard?.writeText(`${subject}\n\n${message}`);
          setCopied(true);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
      <div>
        <h3 className="font-semibold">{c.proposal.title}</h3>
        <ol className="mt-2 list-decimal space-y-1 ps-5">
          {c.proposal.items.map((i) => (
            <li key={i.text}>{i.text}</li>
          ))}
        </ol>
        <p className="mt-2 text-fg-muted">{c.proposal.next_step}</p>
      </div>
      <details className="rounded-xl border border-line p-3">
        <summary className="cursor-pointer font-medium">Evidence for each statement</summary>
        <ul className="mt-2 space-y-3">
          {facts.map((f, i) => (
            <li key={i}>
              <p>{f.text}</p>
              {f.evidence.map((id) => (
                <p key={id} className="text-xs text-fg-subtle">
                  ↳ {proof.get(id)}
                </p>
              ))}
            </li>
          ))}
        </ul>
      </details>
      {c.unsure.length > 0 && (
        <div>
          <p className="font-medium">Check before sending</p>
          <ul className="list-disc ps-5 text-fg-muted">
            {c.unsure.map((u) => (
              <li key={u}>{u}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-fg-subtle">
        <Chip tone="ai">AI</Chip> Written on {when(draft.created_at)}.
      </p>
    </div>
  );
}
