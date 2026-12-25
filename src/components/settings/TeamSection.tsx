'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, Button, Card, Chip, ErrorText, Field, Input, Select, Skeleton } from '@/components/ui';
import { ROLE_LABELS, type Role } from '@/lib/roles';

type MemberRow = { id: string; email: string; name: string; role: Role; active: boolean; last_seen_at: string | null };
type InviteRow = { id: string; email: string; role: Role; expires_at: string };

type NewLink = { link: string; reset?: boolean };

export default function TeamSection({ me, myRole }: { me: string; myRole: Role }) {
  const [data, setData] = useState<{ members: MemberRow[]; invites: InviteRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<NewLink | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ members: MemberRow[]; invites: InviteRow[] }>('/api/app/team')
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function invite(form: HTMLFormElement) {
    setBusy(true);
    setError(null);
    try {
      const res = await api<NewLink>('/api/app/team', { method: 'POST', json: Object.fromEntries(new FormData(form)) });
      setLink(res);
      form.reset();
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function update(memberId: string, patch: { active?: boolean; role?: Role }) {
    setError(null);
    try {
      await api('/api/app/team', { method: 'PATCH', json: { memberId, ...patch } });
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function reset(memberId: string) {
    setError(null);
    try {
      setLink(await api<NewLink>('/api/app/team', { method: 'POST', json: { resetMemberId: memberId } }));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const grantable: Role[] = myRole === 'owner' ? ['admin', 'member', 'viewer'] : ['member', 'viewer'];

  return (
    <Card title="Team">
      <div id="team" className="space-y-5">
        {!data ? (
          <Skeleton rows={3} />
        ) : (
          <ul className="divide-y divide-line">
            {data.members.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">
                    {m.name} {m.id === me && <span className="text-fg-subtle">(you)</span>}
                  </p>
                  <p className="truncate text-xs text-fg-subtle">{m.email}</p>
                </div>
                {!m.active && <Chip tone="attention">Access off</Chip>}
                {m.role === 'owner' || m.id === me || (myRole !== 'owner' && m.role === 'admin') ? (
                  <Chip>{m.role}</Chip>
                ) : (
                  <>
                    <Select aria-label={`Role for ${m.name}`} value={m.role} onChange={(e) => update(m.id, { role: e.target.value as Role })} className="!h-8 w-auto text-xs">
                      {grantable.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </Select>
                    <Button size="sm" onClick={() => reset(m.id)} aria-label={`New password link for ${m.name}`}>
                      New password link
                    </Button>
                    <Button size="sm" tone={m.active ? 'danger' : 'secondary'} onClick={() => update(m.id, { active: !m.active })}>
                      {m.active ? 'Turn access off' : 'Turn access on'}
                    </Button>
                  </>
                )}
              </li>
            ))}
            {data.invites.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-3 text-sm">
                <span className="flex-1 truncate text-fg-muted">{i.email}</span>
                <Chip tone="brand">Invited as {i.role}</Chip>
              </li>
            ))}
          </ul>
        )}

        <form
          className="grid gap-3 sm:grid-cols-[1fr_200px_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            invite(e.currentTarget);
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
            Create invite link
          </Button>
        </form>
        {link && (
          <div className="rounded-xl border border-line bg-muted p-3 text-sm">
            <p className="mb-2 font-medium">Send this link to them yourself; we do not email it. It works once, for {link.reset ? '24 hours' : '7 days'}.</p>
            <div className="flex gap-2">
              <Input readOnly value={link.link} onFocus={(e) => e.currentTarget.select()} />
              <Button onClick={() => navigator.clipboard?.writeText(link.link)}>Copy</Button>
            </div>
          </div>
        )}
        <ErrorText message={error} />
      </div>
    </Card>
  );
}
