import { describe, expect, it } from 'vitest';
import { EMAIL_KINDS, parseSender, renderEmail, type EmailContent } from '../email';

const LINK = 'https://app.example.com/invite/abc';
const ALL: EmailContent[] = [
  { kind: 'invite', company: 'Acme', inviter: 'Sana', role: 'member', link: LINK, days: 7 },
  { kind: 'verify', link: LINK, hours: 24 },
  { kind: 'reset', link: LINK, validFor: '1 hour' },
  { kind: 'password_changed' },
  { kind: 'two_step_off' },
  { kind: 'recovery_code_used', left: 3 },
  { kind: 'support_link', clearedTwoStep: true, link: LINK },
  { kind: 'staff_invite', role: 'support', link: LINK, hours: 24 },
  { kind: 'staff_reset', link: LINK, hours: 1 },
  { kind: 'staff_changed', what: 'Your password was changed.' },
];

describe('emails', () => {
  it('has a subject, plain text and HTML for every kind', () => {
    expect(ALL.map((e) => e.kind).sort()).toEqual([...EMAIL_KINDS].sort());
    for (const e of ALL) {
      const { subject, text, html } = renderEmail(e);
      expect(subject.length).toBeGreaterThan(8);
      expect(subject.length).toBeLessThan(140);
      expect(text).toMatch(/MTK Prospect AI/);
      expect(html).toMatch(/^<!doctype html>/);
      if ('link' in e) {
        expect(text).toContain(LINK);
        expect(html.split(LINK).length).toBeGreaterThan(2); // the button, and written out
      }
    }
  });
  it('keeps names from adding markup or lines to the subject', () => {
    const { subject, text, html } = renderEmail({ kind: 'invite', company: '<b>Evil</b>\r\nBcc: x@y.z', inviter: '"><img src=x>', role: 'member', link: LINK, days: 7 });
    expect(subject).not.toMatch(/[\r\n]/);
    expect(html).not.toMatch(/<b>Evil|<img/);
    expect(html).toContain('&lt;b&gt;Evil');
    expect(text).toContain('<b>Evil</b> Bcc');
  });
  it('reads the sender from a name and an address', () => {
    expect(parseSender('MTK Prospect AI <no-reply@mtk.example>')).toEqual({ name: 'MTK Prospect AI', email: 'no-reply@mtk.example' });
    expect(parseSender('no-reply@mtk.example')).toEqual({ name: 'MTK Prospect AI', email: 'no-reply@mtk.example' });
    for (const bad of ['', 'nobody', 'A <b>', undefined]) expect(parseSender(bad)).toBeNull();
  });
});
