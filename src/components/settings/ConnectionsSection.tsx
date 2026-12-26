'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, Button, Card, Chip, ErrorText, Field, Input, Select, Skeleton } from '@/components/ui';
import type { Connection } from '@/lib/types';

/** Where accepted prospects can be sent. */
export default function ConnectionsSection({ address }: { address: string }) {
  const [list, setList] = useState<Connection[] | null>(null);
  const [kind, setKind] = useState<Connection['kind']>('mtk_crm');
  const [secret, setSecret] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [crmOn, setCrmOn] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ connections: Connection[]; mtkCrmOn: boolean }>('/api/app/connections')
      .then((d) => {
        setList(d.connections);
        setCrmOn(d.mtkCrmOn);
      })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="CRM connections">
      <div className="space-y-5">
        {!list ? (
          !error && <Skeleton rows={2} />
        ) : list.length === 0 ? (
          <p className="text-sm text-fg-muted">No connections yet. You can also export a CSV file from Prospects for any CRM.</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{c.name}</p>
                  <p className="truncate text-xs text-fg-subtle">{c.url}</p>
                  {Boolean(c.waiting) && <p className="mt-1 text-xs text-fg-muted">{c.waiting === 1 ? '1 do-not-contact mark is' : `${c.waiting} do-not-contact marks are`} waiting to reach this CRM. New leads go there only after that.</p>}
                  {replacing === c.id && (
                    <form
                      className="mt-2 flex flex-wrap items-end gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const token = String(new FormData(e.currentTarget).get('token'));
                        run(async () => {
                          await api('/api/app/connections', { method: 'PATCH', json: { id: c.id, token } });
                          setReplacing(null);
                        });
                      }}
                    >
                      <Field label="New key">
                        <Input name="token" type="password" autoComplete="off" required minLength={16} maxLength={300} />
                      </Field>
                      <Button type="submit" size="sm" tone="primary" disabled={busy}>
                        Save key
                      </Button>
                      <Button size="sm" tone="ghost" onClick={() => setReplacing(null)}>
                        Cancel
                      </Button>
                    </form>
                  )}
                  {c.kind === 'webhook' && (
                    <details className="mt-1 text-xs text-fg-muted">
                      <summary className="cursor-pointer py-1">Let this CRM report deal stages back</summary>
                      <p className="mt-1">Send signed events, using the same signing secret, to:</p>
                      <code className="mt-1 block break-all rounded-lg bg-muted px-2 py-1.5">{`${address}/api/crm/events/${c.id}`}</code>
                    </details>
                  )}
                </div>
                <Chip>{c.kind === 'mtk_crm' ? 'MTK CRM' : 'Webhook'}</Chip>
                {confirming === c.id ? (
                  <>
                    <Button size="sm" tone="danger" disabled={busy} onClick={() => run(async () => void (await api('/api/app/connections', { method: 'DELETE', json: { id: c.id } })))}>
                      Delete and forget what was sent
                    </Button>
                    <Button size="sm" tone="ghost" onClick={() => setConfirming(null)}>
                      Keep
                    </Button>
                  </>
                ) : (
                  <>
                    {c.kind === 'mtk_crm' && replacing !== c.id && (
                      <Button size="sm" tone="ghost" onClick={() => setReplacing(c.id)} aria-label={`Change the key of ${c.name}`}>
                        Change key
                      </Button>
                    )}
                    <Button size="sm" tone="ghost" onClick={() => setConfirming(c.id)} aria-label={`Delete ${c.name}`}>
                      Delete
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <form
          className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            run(async () => {
              const res = await api<{ signingSecret?: string }>('/api/app/connections', { method: 'POST', json: Object.fromEntries(new FormData(form)) });
              setSecret(res.signingSecret ?? null);
              form.reset();
              setKind('mtk_crm');
            });
          }}
        >
          <Field label="Kind">
            <Select name="kind" value={kind} onChange={(e) => setKind(e.target.value as Connection['kind'])}>
              <option value="mtk_crm">MTK CRM (Raw leads)</option>
              <option value="webhook">Webhook for another CRM</option>
            </Select>
          </Field>
          <Field label="Name">
            <Input name="name" required minLength={2} maxLength={80} placeholder="Our CRM" />
          </Field>
          <Field label="Address" hint={kind === 'mtk_crm' ? `The address you open your CRM at. Both systems check their do-not-contact lists before each lead.${crmOn ? '' : ' Sending there is turned off for now.'}` : 'We send a signed POST request here for each prospect you choose to send.'}>
            <Input name="url" type="url" required placeholder="https://" />
          </Field>
          {kind === 'mtk_crm' && (
            <Field label="Key" hint="Made in the CRM by its owner, under Settings, MTK Prospect AI. It is shown there once.">
              <Input name="token" type="password" autoComplete="off" required minLength={16} maxLength={300} />
            </Field>
          )}
          <div className="sm:col-span-2">
            <Button type="submit" tone="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Add connection'}
            </Button>
          </div>
        </form>
        {secret && (
          <div className="rounded-xl border border-line bg-muted p-3 text-sm">
            <p className="mb-2 font-medium">Signing secret. Copy it now; it is not shown again.</p>
            <div className="flex gap-2">
              <Input readOnly value={secret} onFocus={(e) => e.currentTarget.select()} aria-label="Signing secret" />
              <Button onClick={() => navigator.clipboard?.writeText(secret)}>Copy</Button>
            </div>
          </div>
        )}
        <ErrorText message={error} />
      </div>
    </Card>
  );
}
