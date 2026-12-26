import { ROLE_NAMES, type Role } from '@/lib/roles';
import { STAFF_ROLE_NAMES, type StaffRole } from '@/lib/staff';

/**
 * Emails to people who use the app. Pure, so every one can be tested as text. Nothing here is ever
 * sent to a prospect. Provider and sending: src/lib/server/mail.ts.
 */
export type EmailContent =
  | { kind: 'invite'; company: string; inviter: string; role: Role; link: string; days: number }
  | { kind: 'verify'; link: string; hours: number }
  | { kind: 'reset'; link: string; validFor: string }
  | { kind: 'password_changed' }
  | { kind: 'two_step_off' }
  | { kind: 'recovery_code_used'; left: number }
  | { kind: 'support_link'; clearedTwoStep: boolean; link: string }
  | { kind: 'staff_invite'; role: StaffRole; link: string; hours: number }
  | { kind: 'staff_reset'; link: string; hours: number }
  | { kind: 'staff_changed'; what: string };
export type EmailKind = EmailContent['kind'];
export const EMAIL_KINDS: readonly EmailKind[] = ['invite', 'verify', 'reset', 'password_changed', 'two_step_off', 'recovery_code_used', 'support_link', 'staff_invite', 'staff_reset', 'staff_changed'];

const NOT_YOU = 'If this was not you, choose a new password now with "Forgot your password?" on the sign-in page, and tell your company’s owner.';
/** Names come from people: one line, no surprises. */
const line = (s: string) => s.replace(/\s+/g, ' ').trim();

type Parts = { subject: string; title: string; body: string[]; button?: { label: string; link: string }; end?: string };

function parts(e: EmailContent): Parts {
  switch (e.kind) {
    case 'invite': {
      const [who, company] = [line(e.inviter), line(e.company)];
      return {
        subject: `${who} invited you to ${company}`,
        title: `Join ${company}`,
        body: [`${who} invited you to work with ${company} in MTK Prospect AI, as ${ROLE_NAMES[e.role].toLowerCase()}.`],
        button: { label: 'Accept the invitation', link: e.link },
        end: `The link works once, for ${e.days} days. If you do not know ${who}, ignore this email and nothing happens.`,
      };
    }
    case 'verify':
      return {
        subject: 'Confirm your email address',
        title: 'Confirm your email address',
        body: ['Confirm that this address is yours, so you can invite your team and get back in if you forget your password.'],
        button: { label: 'Confirm this address', link: e.link },
        end: `The link works once, for ${e.hours} hours. If you did not create an account, ignore this email.`,
      };
    case 'reset':
      return {
        subject: 'Choose a new password',
        title: 'Choose a new password',
        body: ['Someone asked for a new password for your account. If it was you, choose one here. It signs you out on every device.'],
        button: { label: 'Choose a new password', link: e.link },
        end: `The link works once, for ${e.validFor}. If you did not ask, ignore this email: your password stays as it is.`,
      };
    case 'password_changed':
      return { subject: 'Your password was changed', title: 'Your password was changed', body: ['The password of your account was just changed, and other devices were signed out.', NOT_YOU] };
    case 'two_step_off':
      return { subject: 'Two-step sign-in was turned off', title: 'Two-step sign-in was turned off', body: ['Your account now opens with the password alone.', NOT_YOU] };
    case 'recovery_code_used':
      return {
        subject: 'A recovery code was used to sign in',
        title: 'A recovery code was used to sign in',
        body: [`You have ${e.left} recovery ${e.left === 1 ? 'code' : 'codes'} left. ${e.left < 4 ? 'Make new ones under My account.' : ''}`.trim(), NOT_YOU],
      };
    case 'support_link':
      return {
        subject: 'MTK support made a new password link for you',
        title: 'MTK support made a new password link for you',
        body: [`MTK support made a link that sets a new password for your account${e.clearedTwoStep ? ', and turned off two-step sign-in' : ''}.`, 'It works once, for 24 hours, and signs you out on every device. If you did not ask for this, do not use it, and tell MTK at once.'],
        button: { label: 'Choose a new password', link: e.link },
      };
    case 'staff_invite':
      return {
        subject: 'You were added to MTK staff',
        title: 'Open your staff account',
        body: [`You were added as ${STAFF_ROLE_NAMES[e.role].toLowerCase()}. Choose a password, then set up two-step sign-in. You need an authenticator app on your phone.`],
        button: { label: 'Open your account', link: e.link },
        end: `The link works once, for ${e.hours} hours. If you do not work with MTK Codex, ignore this email.`,
      };
    case 'staff_reset':
      return {
        subject: 'Choose a new staff password',
        title: 'Choose a new staff password',
        body: ['Someone asked for a new password for your MTK staff account. It signs you out everywhere. You still need the code from your authenticator app.'],
        button: { label: 'Choose a new password', link: e.link },
        end: `The link works once, for ${e.hours} ${e.hours === 1 ? 'hour' : 'hours'}. If you did not ask, tell a platform owner.`,
      };
    case 'staff_changed':
      return { subject: 'Your staff account was changed', title: 'Your staff account was changed', body: [e.what, 'If this was not you, tell a platform owner at once.'] };
  }
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Tables and inline styles, because mail programs read little else. */
export function renderEmail(e: EmailContent): { subject: string; text: string; html: string } {
  const { subject, title, body, button, end } = parts(e);
  const sign = 'MTK Prospect AI, by MTK Codex. This is an automatic message about your account.';
  const text = [title, ...body, ...(button ? [`${button.label}:\n${button.link}`] : []), ...(end ? [end] : []), sign].join('\n\n');
  const p = (s: string, style = 'color:#33433f;font-size:15px') => `<p style="margin:0 0 16px;line-height:1.55;${style}">${escape(s)}</p>`;
  const small = 'color:#5d6d69;font-size:13px';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(subject)}</title></head><body style="margin:0;background:#f3f7f6;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #dfe8e5;border-radius:12px"><tr><td style="padding:28px"><p style="margin:0 0 20px;font-size:14px;font-weight:700;color:#0f7033">MTK Prospect AI</p><h1 style="margin:0 0 16px;font-size:21px;line-height:1.3;color:#10201c">${escape(title)}</h1>${body.map((b) => p(b)).join('')}${
    button
      ? `<p style="margin:24px 0"><a href="${escape(button.link)}" style="display:inline-block;background:#0f7033;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 20px;border-radius:8px">${escape(button.label)}</a></p>${p('If the button does not work, copy this address:', small)}<p style="margin:0 0 16px;word-break:break-all;${small}">${escape(button.link)}</p>`
      : ''
  }${end ? p(end, small) : ''}</td></tr></table><p style="max-width:520px;margin:16px auto 0;color:#5d6d69;font-size:12px">${escape(sign)}</p></td></tr></table></body></html>`;
  return { subject, text, html };
}

/** `Name <address>` or an address alone; null when it is neither. */
export function parseSender(value: string | undefined): { name: string; email: string } | null {
  const [, name = '', email = ''] = /^(?:([^<>]*)<)?\s*([^\s<>@]+@[^\s<>@]+\.[^\s<>@]+?)\s*>?$/.exec((value ?? '').trim()) ?? [];
  return email ? { name: line(name) || 'MTK Prospect AI', email } : null;
}
