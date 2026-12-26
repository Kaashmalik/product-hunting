import { STAFF_ROLES, type StaffRole } from '@/lib/staff';
import { fail, json, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { hashToken, newToken } from '@/lib/server/session';
import { linkTo } from '@/lib/server/site';
import { mailStaff, STAFF_LINK_HOURS, staffDo, withStaff } from '@/lib/server/staff';
import { bool, email as cleanEmail, oneOf, text, uuid } from '@/lib/validate';

type Row = { id: string; email: string; name: string; role: StaffRole; active: boolean; totp_secret_enc: string | null; password_hash: string | null; created_at: string; last_seen_at: string | null };

export function GET(req: Request) {
  return withStaff(req, 'staff.read', async (s) => {
    const rows = await systemDb.select<Row>('staff', { select: 'id,email,name,role,active,totp_secret_enc,password_hash,created_at,last_seen_at', order: 'created_at.asc' });
    return json({ staff: rows.map(({ totp_secret_enc, password_hash, ...r }) => ({ ...r, ready: Boolean(totp_secret_enc && password_hash), you: r.id === s.id })) });
  });
}

const newLink = () => {
  const token = newToken();
  return { link: linkTo(`/staff/join/${token}`), p_link_hash: hashToken(token), p_expires: new Date(Date.now() + STAFF_LINK_HOURS * 3_600_000).toISOString() };
};

/** Adds a person. The link is shown to the owner who made it, and emailed when email is set up. It opens nothing without setting up a second step. */
export function POST(req: Request) {
  return withStaff(req, 'staff.manage', async (s) => {
    const body = await readJson(req);
    const [email, name, role] = [cleanEmail(body.email), text(body.name, 80, 2), oneOf(body.role, STAFF_ROLES)];
    if (!email) return fail('Enter a valid email address.');
    if (!name) return fail('Enter their name.');
    if (!role) return fail('Choose a role.');
    const { link, ...made } = newLink();
    const id = await staffDo<string>(req, s, 'staff_invite', { p_email: email, p_name: name, p_role: role, ...made }, body.reason);
    return json({ id, link, emailed: mailStaff(email, { kind: 'staff_invite', role, link, hours: STAFF_LINK_HOURS }) });
  });
}

/** Changes `role` or `active`, makes a new password link (`newLink`), or removes a lost authenticator (`clearTwoStep`). `was` is the role the screen showed. */
export function PATCH(req: Request) {
  return withStaff(req, 'staff.manage', async (s) => {
    const body = await readJson(req);
    const [id, was] = [uuid(body.id), oneOf(body.was, STAFF_ROLES)];
    const role = body.role === undefined ? null : oneOf(body.role, STAFF_ROLES);
    const active = body.active === undefined ? null : bool(body.active);
    if (!id || !was || (body.role !== undefined && !role) || (body.active !== undefined && active === null)) return fail('Send id, the role it had, and what to change.');
    const clear = body.clearTwoStep === true;
    if (!role && active === null && !clear && body.newLink !== true) return fail('Choose what to change.');
    const { link, ...made } = body.newLink === true ? newLink() : { link: undefined, p_link_hash: null, p_expires: null };
    await staffDo(req, s, 'staff_change', { p_id: id, p_was: was, p_role: role, p_active: active, p_clear_two_step: clear, ...made }, body.reason);
    const person = await systemDb.one<{ email: string }>('staff', { id: `eq.${id}`, select: 'email' });
    if (person && link) mailStaff(person.email, { kind: 'staff_reset', link, hours: STAFF_LINK_HOURS });
    else if (person) mailStaff(person.email, { kind: 'staff_changed', what: clear ? 'Two-step sign-in was reset. Set it up again when you next sign in.' : active === false ? 'Your access was turned off.' : 'Your access or role was changed.' });
    return json({ ok: true, ...(link ? { link } : {}) });
  });
}
