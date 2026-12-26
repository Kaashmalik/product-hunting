'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, Button, Card, Chip, ErrorText, Field, Input, Select, Skeleton, Toast, UsageBar } from '@/components/ui';
import { ROLE_LABELS, ROLE_NAMES, type Role } from '@/lib/roles';

type MemberRow = { id: string; email: string; name: string; role: Role; active: boolean; can_export: boolean; last_seen_at: string | null };
type InviteRow = { id: string; email: string; role: Role; expires_at: string; expired: boolean; email_status: 'queued' | 'sent' | 'failed' | null };
type Team = { members: MemberRow[]; invites: InviteRow[]; seats: { used: number; limit: number }; emailReady: boolean };
type Made = { link?: string; emailed?: boolean; reset?: boolean };

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const URL = '/api/app/team';

export default function TeamSection({ me, myRole }: { me: string; myRole: Role }) {
  const [data, setData] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<(Made & { link: string }) | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      api<Team>(URL)
        .then(setData)
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => void load(), [load]);
  // An email that is on its way: look again until it left.
  const waiting = data?.invites.some((i) => i.email_status === 'queued' && !i.expired) ?? false;
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(load, 4000);
    return () => clearTimeout(t);
  }, [waiting, data, load]);

  /** Every change goes through here: one at a time, then the list is read again. */
  async function send(method: 'POST' | 'PATCH' | 'DELETE', json: Record<string, unknown>, done: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const res = await api<Made>(URL, { method, json });
      setMade(res.link ? { ...res, link: res.link } : null);
      setToast(res.link ? null : done);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      await load();
      setBusy(false);
    }
  }

  const grantable: Role[] = myRole === 'owner' ? ['admin', 'member', 'viewer'] : ['member', 'viewer'];
  const seats = data?.seats;

  return (
    <Card title="Team">
      <div id="team" className="space-y-6">
        {!data ? (
          error ? null : <Skeleton rows={3} />
        ) : (
          <>
            <div>
              <UsageBar label="Seats" used={seats!.used} limit={seats!.limit} text={`${seats!.used} of ${seats!.limit} in use`} />
              <p className="mt-1 text-xs text-fg-subtle">
                {seats!.used > seats!.limit ? 'You have more people than your plan has seats. Nobody loses access, but nobody new can join until there is room.' : 'Open invitations hold a seat. Turning access off, or taking an invitation back, frees one.'}
              </p>
            </div>

            <section aria-labelledby="team-people">
              <h3 id="team-people" className="text-sm font-semibold">
                People
              </h3>
              <ul className="divide-y divide-line">
                {data.members.map((m) => (
                  <Person key={m.id} m={m} me={me} fixed={m.role === 'owner' || m.id === me || (myRole !== 'owner' && m.role === 'admin')} grantable={grantable} busy={busy} byEmail={data.emailReady} send={send} />
                ))}
              </ul>
            </section>

            <section aria-labelledby="team-invites">
              <h3 id="team-invites" className="text-sm font-semibold">
                Open invitations
              </h3>
              {data.invites.length === 0 ? (
                <p className="py-3 text-sm text-fg-muted">None. Invite someone below.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {data.invites.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center gap-2 py-3">
                      <div className="min-w-48 flex-1">
                        <p className="truncate text-sm font-medium">{i.email}</p>
                        <p className="text-xs text-fg-subtle">
                          {ROLE_NAMES[i.role]}, {i.expired ? `ended ${day(i.expires_at)}` : `open until ${day(i.expires_at)}`}
                        </p>
                      </div>
                      {i.expired ? (
                        <Chip tone="attention">Expired</Chip>
                      ) : i.email_status === 'failed' ? (
                        <Chip tone="attention">Email not delivered</Chip>
                      ) : i.email_status === 'queued' ? (
                        <Chip>Sending…</Chip>
                      ) : (
                        <Chip tone="brand">{i.email_status === 'sent' ? 'Email sent' : 'Link made'}</Chip>
                      )}
                      {grantable.includes(i.role) && (
                        <>
                          <Button size="sm" disabled={busy} aria-label={`${data.emailReady ? 'Send again to' : 'New link for'} ${i.email}`} onClick={() => send('POST', { resendInviteId: i.id }, `Sent again to ${i.email}. The old link no longer works.`)}>
                            {data.emailReady ? 'Send again' : 'New link'}
                          </Button>
                          {data.emailReady && (
                            <Button size="sm" disabled={busy} aria-label={`Get a link for ${i.email}`} onClick={() => send('POST', { resendInviteId: i.id, share: true }, '')}>
                              Get a link
                            </Button>
                          )}
                          <Button size="sm" tone="danger" disabled={busy} aria-label={`Take back the invitation for ${i.email}`} onClick={() => send('DELETE', { inviteId: i.id }, 'Invitation taken back. Its link no longer works.')}>
                            Take back
                          </Button>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <form
              className="grid gap-3 sm:grid-cols-[1fr_220px_auto] sm:items-end"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const given = Object.fromEntries(new FormData(form));
                if (await send('POST', given, `Invitation sent to ${given.email}.`)) form.reset();
              }}
            >
              <Field label="Invite by email">
                <Input name="email" type="email" required placeholder="sana@yourcompany.com" />
              </Field>
              <Field label="Role">
                <Select name="role" defaultValue="member">
                  {grantable.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button tone="primary" type="submit" disabled={busy}>
                {data.emailReady ? 'Send invitation' : 'Create invite link'}
              </Button>
            </form>
          </>
        )}
        {made && (
          <div role="status" className="rounded-xl border border-line bg-muted p-3 text-sm">
            <p className="mb-2 font-medium">Send this link to them yourself; we did not email it. It works once, for {made.reset ? '24 hours' : '7 days'}. Anyone who has it can use it.</p>
            <div className="flex gap-2">
              <Input readOnly aria-label="Link to send" value={made.link} onFocus={(e) => e.currentTarget.select()} />
              <Button onClick={() => navigator.clipboard?.writeText(made.link).then(() => setToast('Link copied.'))}>Copy</Button>
            </div>
          </div>
        )}
        <ErrorText message={error} />
      </div>
      <Toast message={toast} onDone={() => setToast(null)} />
    </Card>
  );
}

type Send = (method: 'POST' | 'PATCH', json: Record<string, unknown>, done: string) => Promise<boolean>;

function Person({ m, me, fixed, grantable, busy, byEmail, send }: { m: MemberRow; me: string; fixed: boolean; grantable: Role[]; busy: boolean; byEmail: boolean; send: Send }) {
  return (
    <li className="flex flex-wrap items-center gap-2 py-3">
      <div className="min-w-48 flex-1">
        <p className="truncate text-sm font-semibold">
          {m.name} {m.id === me && <span className="text-fg-subtle">(you)</span>}
        </p>
        <p className="truncate text-xs text-fg-subtle">{m.email}</p>
      </div>
      {!m.active && <Chip tone="attention">Access off</Chip>}
      {fixed ? (
        <Chip>{ROLE_NAMES[m.role]}</Chip>
      ) : (
        <>
          {m.role === 'member' && (
            <label className="flex h-8 items-center gap-2 text-xs font-medium">
              <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={m.can_export} disabled={busy} aria-label={`May export: ${m.name}`} onChange={(e) => send('PATCH', { memberId: m.id, canExport: e.target.checked }, e.target.checked ? `${m.name} can now export prospects.` : `${m.name} can no longer export prospects.`)} />
              May export
            </label>
          )}
          <Select aria-label={`Role for ${m.name}`} value={m.role} disabled={busy} onChange={(e) => send('PATCH', { memberId: m.id, role: e.target.value }, `${m.name} is now ${ROLE_NAMES[e.target.value as Role].toLowerCase()}.`)} className="!h-8 !w-auto !py-0 text-xs">
            {grantable.map((r) => (
              <option key={r} value={r}>
                {ROLE_NAMES[r]}
              </option>
            ))}
          </Select>
          <Button size="sm" disabled={busy} onClick={() => send('POST', { resetMemberId: m.id }, `${m.name} gets an email with a new password link.`)} aria-label={`${byEmail ? 'Email a password link' : 'New password link'}: ${m.name}`}>
            {byEmail ? 'Email a password link' : 'New password link'}
          </Button>
          <Button size="sm" tone={m.active ? 'danger' : 'secondary'} disabled={busy} aria-label={`Turn access ${m.active ? 'off' : 'on'} for ${m.name}`} onClick={() => send('PATCH', { memberId: m.id, active: !m.active }, m.active ? `${m.name} was signed out and can no longer sign in.` : `${m.name} can sign in again.`)}>
            {m.active ? 'Turn access off' : 'Turn access on'}
          </Button>
        </>
      )}
    </li>
  );
}
