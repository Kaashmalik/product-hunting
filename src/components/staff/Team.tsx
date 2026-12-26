'use client';

import { LinkResult, time, useAsk, useStaff, Waiting } from '@/components/staff/parts';
import { api, Button, Card, Chip, Field, Input, Select } from '@/components/ui';
import { STAFF_ROLE_LABELS, STAFF_ROLE_NAMES, STAFF_ROLES, type StaffRole } from '@/lib/staff';

type Person = { id: string; email: string; name: string; role: StaffRole; active: boolean; ready: boolean; you: boolean; last_seen_at: string | null };
const RoleField = ({ value }: { value: StaffRole }) => (
  <Field label="Role">
    <Select name="role" defaultValue={value}>
      {[...STAFF_ROLES].reverse().map((r) => (
        <option key={r} value={r}>
          {STAFF_ROLE_LABELS[r]}
        </option>
      ))}
    </Select>
  </Field>
);

export default function Team({ canManage }: { canManage: boolean }) {
  const { data, error, load } = useStaff<{ staff: Person[] }>('/api/platform/team');
  const { setAsk, dialog } = useAsk(load);
  if (!data) return <Waiting error={error} load={load} />;
  const change = (p: Person, json: Record<string, unknown>) => api<{ link?: string }>('/api/platform/team', { method: 'PATCH', json: { id: p.id, was: p.role, ...json } });
  const add = () =>
    setAsk({
      title: 'Add someone to staff',
      effect: 'They get a link for their first password, and must set up two-step sign-in before they see anything. No role can open a customer’s prospects.',
      submit: 'Add them',
      fields: (
        <>
          <Field label="Name">
            <Input name="name" required minLength={2} maxLength={80} autoComplete="off" />
          </Field>
          <Field label="Work email">
            <Input name="email" type="email" required autoComplete="off" />
          </Field>
          <RoleField value="support" />
        </>
      ),
      run: async (f) => {
        const r = await api<{ link: string; emailed: boolean }>('/api/platform/team', { method: 'POST', json: f });
        return <LinkResult link={r.link}>{r.emailed ? 'We are emailing them this link too.' : 'Give this link to them only.'} It works once, for 24 hours.</LinkResult>;
      },
    });
  const link = (p: Person) =>
    setAsk({
      title: `New password link for ${p.name}`,
      effect: 'Their current password works until they use the link. Two-step sign-in stays on.',
      submit: 'Make the link',
      run: async (f) => {
        const r = await change(p, { newLink: true, reason: f.reason });
        return <LinkResult link={r.link ?? ''}>Give this link to {p.name} only. It works once, for 24 hours.</LinkResult>;
      },
    });
  return (
    <Card
      title="People"
      actions={
        canManage && (
          <Button tone="primary" size="sm" onClick={add}>
            Add someone
          </Button>
        )
      }
    >
      <ul className="-my-2 divide-y divide-line text-sm">
        {data.staff.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <span className="min-w-0 flex-1 basis-56">
              <span className="font-semibold">{p.name}</span> {p.you && <Chip tone="brand">You</Chip>}
              <span className="block break-all text-xs text-fg-subtle">
                {p.email}, last here: {time(p.last_seen_at)}
              </span>
            </span>
            <span className="text-fg-muted">{STAFF_ROLE_NAMES[p.role]}</span>
            <Chip tone={!p.active ? 'neutral' : p.ready ? 'brand' : 'attention'}>{!p.active ? 'Off' : p.ready ? 'Active' : 'Not set up yet'}</Chip>
            {canManage && !p.you && (
              <span className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  aria-label={`Role of ${p.name}`}
                  onClick={() => setAsk({ title: `Role of ${p.name}`, effect: 'It counts from their next click.', submit: 'Change the role', fields: <RoleField value={p.role} />, run: async (f) => void (await change(p, { role: f.role, reason: f.reason })) })}
                >
                  Role
                </Button>
                {p.active && (
                  <Button size="sm" aria-label={`New link for ${p.name} to choose a password`} onClick={() => link(p)}>
                    New link
                  </Button>
                )}
                {p.active && p.ready && (
                  <Button
                    size="sm"
                    aria-label={`Lost phone: reset two-step sign-in of ${p.name}`}
                    onClick={() =>
                      setAsk({
                        title: `Reset two-step sign-in of ${p.name}`,
                        effect: 'For a lost phone without recovery codes. Speak to them first. They are signed out, and set it up again after their password.',
                        submit: 'Reset it',
                        danger: true,
                        run: async (f) => void (await change(p, { clearTwoStep: true, reason: f.reason })),
                      })
                    }
                  >
                    Lost phone
                  </Button>
                )}
                <Button
                  size="sm"
                  tone={p.active ? 'danger' : 'secondary'}
                  aria-label={`${p.active ? 'Turn off' : 'Turn on'}: access of ${p.name}`}
                  onClick={() =>
                    setAsk({
                      title: `Turn ${p.active ? 'off' : 'on'} the access of ${p.name}`,
                      effect: p.active ? 'They are signed out everywhere at once. What they did stays in the log.' : 'They can sign in again with their password and code.',
                      submit: p.active ? 'Turn off' : 'Turn on',
                      danger: p.active,
                      run: async (f) => void (await change(p, { active: !p.active, reason: f.reason })),
                    })
                  }
                >
                  {p.active ? 'Turn off' : 'Turn on'}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {dialog}
    </Card>
  );
}
