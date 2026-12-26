import { after } from 'next/server';
import { parseSender, renderEmail, type EmailContent } from '@/lib/email';
import { tenantDb } from '@/lib/server/db';
import { runDueJobs } from '@/lib/server/jobs';
import { logError } from '@/lib/server/ops';
import { encryptText } from '@/lib/server/secretbox';

/**
 * Sending email, whoever the provider is. EMAIL_PROVIDER picks one of the senders below; empty means
 * email is off and people copy links by hand. Add a provider by adding a sender: it turns one
 * message into one request. Never log what is sent or what the provider answers: both hold links.
 */
type Message = { id: string; from: { name: string; email: string }; replyTo: string | null; to: string; subject: string; text: string; html: string };
type Sender = { needsKey: boolean; request: (m: Message, key: string) => { url: string; headers: Record<string, string>; body: unknown } | null };

const SENDERS: Record<string, Sender> = {
  resend: {
    needsKey: true,
    // The same key for every try: Resend then delivers it once even if an answer was lost.
    request: (m, key) => ({ url: 'https://api.resend.com/emails', headers: { Authorization: `Bearer ${key}`, 'Idempotency-Key': m.id }, body: { from: `${m.from.name.replace(/[",;<>]/g, '')} <${m.from.email}>`, to: [m.to], subject: m.subject, text: m.text, html: m.html, ...(m.replyTo ? { reply_to: m.replyTo } : {}) } }),
  },
  brevo: {
    needsKey: true,
    request: (m, key) => ({ url: 'https://api.brevo.com/v3/smtp/email', headers: { 'api-key': key }, body: { sender: m.from, to: [{ email: m.to }], subject: m.subject, textContent: m.text, htmlContent: m.html, ...(m.replyTo ? { replyTo: { email: m.replyTo } } : {}) } }),
  },
  // Catches mail on this computer for development and tests (https://mailpit.axllent.org). Sends nothing on.
  mailpit: {
    needsKey: false,
    request: (m) => {
      const url = new URL('/api/v1/send', process.env.EMAIL_URL || 'http://127.0.0.1:8025');
      if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return null;
      return { url: url.href, headers: {}, body: { From: { Name: m.from.name, Email: m.from.email }, To: [{ Email: m.to }], Subject: m.subject, Text: m.text, HTML: m.html, ...(m.replyTo ? { ReplyTo: [{ Email: m.replyTo }] } : {}) } };
    },
  },
};

const setting = (name: string) => (process.env[name] || '').trim();
function setUp() {
  const sender = SENDERS[setting('EMAIL_PROVIDER')];
  const from = parseSender(setting('EMAIL_FROM'));
  const key = setting('EMAIL_API_KEY');
  return sender && from && (key || !sender.needsKey) ? { sender, from, key } : null;
}
export const emailReady = () => setUp() !== null;

export type SendResult = { ok: true } | { ok: false; retry: boolean; message: string };

/** One try. `message` is safe to store and show. */
export async function sendEmail(id: string, to: string, content: EmailContent): Promise<SendResult> {
  const mail = setUp();
  if (!mail) return { ok: false, retry: false, message: 'Email is not set up.' };
  const request = mail.sender.request({ id, from: mail.from, replyTo: parseSender(setting('EMAIL_REPLY_TO') || setting('CONTACT_EMAIL'))?.email ?? null, to, ...renderEmail(content) }, mail.key);
  if (!request) return { ok: false, retry: false, message: 'Email is not set up.' };
  let res: Response;
  try {
    res = await fetch(request.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...request.headers }, body: JSON.stringify(request.body), redirect: 'error', signal: AbortSignal.timeout(10_000) });
  } catch {
    return { ok: false, retry: true, message: 'The email service did not answer.' };
  }
  await res.body?.cancel().catch(() => {});
  if (res.ok) return { ok: true };
  const retry = res.status === 429 || res.status === 408 || res.status >= 500;
  return { ok: false, retry, message: retry ? `The email service is busy (${res.status}).` : `The email service refused this email (${res.status}).` };
}

/**
 * Queues an email and sends it after the answer. `key` names the event: the same key twice is one
 * email. False when email is off. What the email says, links too, is stored encrypted until it is sent.
 */
export async function queueEmail(tenantId: string, to: string, content: EmailContent, key: string, about: { inviteId?: string; memberId?: string } = {}): Promise<boolean> {
  if (!emailReady()) return false;
  await tenantDb(tenantId).rpc('queue_email', { p_kind: content.kind, p_to: to, p_payload: encryptText(JSON.stringify(content)), p_key: `${content.kind}:${key}`, p_invite: about.inviteId ?? null, p_member: about.memberId ?? null });
  after(() => runDueJobs());
  return true;
}

/** A message about something that already happened. It must never undo or block it. */
export async function notify(tenantId: string, member: { id: string; email: string }, content: EmailContent, key: string): Promise<void> {
  await queueEmail(tenantId, member.email, content, key, { memberId: member.id }).catch((error) => logError('notice', error, tenantId));
}
