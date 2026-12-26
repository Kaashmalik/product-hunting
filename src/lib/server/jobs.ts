import { SECOND_LOOK_HOURS, settleWithoutWebsite, type AuditOutcome, type WebsiteSearch } from '@/lib/audit';
import { MARKETS } from '@/lib/markets';
import { COUNTRY_CODES } from '@/lib/places';
import { scoreProspect } from '@/lib/score';
import type { SearchParams } from '@/lib/runs';
import type { Offer, Prospect } from '@/lib/types';
import { oneOf } from '@/lib/validate';
import { checkWebsite } from '@/lib/server/audit-run';
import { systemDb, tenantDb } from '@/lib/server/db';
import { MTK_CRM_OFF } from '@/lib/crm-events';
import { deliver, type ConnectionKind } from '@/lib/server/deliver';
import { mtkCrmOn, parseKey, sendLead, sendNotices, type LeadResult } from '@/lib/server/mtk-crm';
import { withoutOwnWebsite } from '@/lib/server/no-website';
import { logError } from '@/lib/server/ops';
import { searchAndImport } from '@/lib/server/search';
import { SafeFetchError } from '@/lib/server/safe-fetch';
import { sendEmail } from '@/lib/server/mail';
import { decryptText } from '@/lib/server/secretbox';
import { linkTo } from '@/lib/server/site';

/**
 * Background work in Postgres (`jobs`), adapted from MTK Tijarat. Runs right after the request
 * that queued it and again every minute from /api/cron/minute, which picks up anything left.
 */
type Job = { id: number; tenant_id: string; kind: 'audit' | 'delivery' | 'search' | 'email'; target_id: string; attempts: number };
/** Also written in claim_jobs (migration 0008), which ends work whose worker was killed before it could count. */
const MAX_ATTEMPTS = 5;
const SECOND_LOOK_MS = SECOND_LOOK_HOURS * 3_600_000;
class Retry extends Error {}

async function runAudit(job: Job): Promise<void> {
  const db = tenantDb(job.tenant_id);
  const audit = await db.one<{ id: string; prospect_id: string; status: string; outcome: AuditOutcome | null; finished_at: string | null }>('audits', { id: `eq.${job.target_id}`, select: 'id,prospect_id,status,outcome,finished_at' });
  // The same check comes back once more when its website was not found the first time.
  const second = audit?.status === 'done' && audit.outcome === 'verifying';
  if (!audit || (audit.status !== 'queued' && !second)) return;
  const p = await db.one<Prospect & { name_key: string }>('prospects', { id: `eq.${audit.prospect_id}`, select: 'id,website,website_note,name_key,country,trade,phone_e164,email,audit_id' });
  if (!p || (second && p.audit_id !== audit.id)) return;
  const due = Date.parse(audit.finished_at ?? '') + SECOND_LOOK_MS;
  if (second && Date.now() < due) return void (await db.insert('jobs', { kind: 'audit', target_id: audit.id, run_at: new Date(due).toISOString() }));
  const country = oneOf(p.country, COUNTRY_CODES);
  const r = await checkWebsite(p.website, country ? MARKETS[country].whatsapp : false);
  let searches: WebsiteSearch[] = [];
  if (r.outcome === 'unlisted') {
    // What a person found out stays true when a check runs again, until it is as old as a check may be.
    searches = (p.audit_id ? await db.one<{ searches: WebsiteSearch[] }>('audits', { id: `eq.${p.audit_id}`, select: 'searches' }) : null)?.searches ?? [];
    Object.assign(r, settleWithoutWebsite(await withoutOwnWebsite(db, p), searches));
  } else if (p.website && second && r.outcome === 'verifying') {
    Object.assign(r, { outcome: 'dead', note: `${new URL(p.website).hostname} does not exist. We looked twice, at least ${SECOND_LOOK_HOURS} hours apart, with and without www.` });
  }
  const score = scoreProspect(p, r.outcome, r.findings, await db.select<Offer>('offers'), searches.at(-1));
  // One step, so nothing is ever half kept. Cancelled or merged away while we were looking: nothing is.
  await db.rpc<boolean>('finish_audit', {
    p_audit: audit.id,
    p_prospect: p.id,
    p_was: second ? 'verifying' : 'queued',
    p_result: { outcome: r.outcome, final_url: r.finalUrl, note: r.note, findings: r.findings, pages: r.pages, looks: r.looks, searches },
    p_score: score,
    p_look_again: r.outcome === 'verifying' ? new Date(Date.now() + SECOND_LOOK_MS).toISOString() : null,
  });
}

type DeliveryRow = { id: string; prospect_id: string; connection_id: string; status: string; prospects: { status: string } | null; payload: Record<string, unknown>; connections: { kind: ConnectionKind; url: string; secret_enc: string } | null };

async function runDelivery(job: Job): Promise<void> {
  const db = tenantDb(job.tenant_id);
  const row = await db.one<DeliveryRow>('deliveries', { id: `eq.${job.target_id}`, select: 'id,prospect_id,connection_id,status,payload,prospects(status),connections(kind,url,secret_enc)' });
  if (!row || row.status !== 'pending' || !row.connections) return;
  const finish = (status: 'sent' | 'failed', message: string) => db.update('deliveries', { id: `eq.${row.id}` }, { status, message, ...(status === 'sent' ? { sent_at: new Date().toISOString() } : {}) });
  // Things may have changed since it was queued.
  if (await db.rpc<boolean>('is_suppressed', { p_prospect: row.prospect_id })) return void (await finish('failed', 'Not sent: they asked not to be contacted.'));
  if (row.prospects?.status !== 'qualified') return void (await finish('failed', 'Not sent: the prospect is no longer accepted.'));
  const crm = row.connections.kind === 'mtk_crm';
  if (crm && !mtkCrmOn()) return void (await finish('failed', MTK_CRM_OFF));
  const secret = decryptText(row.connections.secret_enc);
  if (!secret) return void (await finish('failed', 'The saved token cannot be read. Add the connection again in Settings.'));
  const key = crm ? parseKey(secret) : null;
  if (crm && !key) return void (await finish('failed', 'Not sent: the saved key is not one from the CRM’s Settings. Paste a new one in Settings.'));
  if (key) {
    // The CRM must know everyone who told us no before it gets anyone new, and one of them may be this one.
    const marks = await sendNotices(linkTo, { tenantId: job.tenant_id, id: row.connection_id });
    if (!marks.done) {
      const message = 'Not sent: the CRM has not taken all our do-not-contact marks yet.';
      if (job.attempts >= MAX_ATTEMPTS) return void (await finish('failed', message));
      await db.update('deliveries', { id: `eq.${row.id}` }, { message: `${message} We will try again.` });
      throw new Retry(message);
    }
    if (await db.rpc<boolean>('is_suppressed', { p_prospect: row.prospect_id })) return void (await finish('failed', 'Not sent: they asked not to be contacted.'));
  }
  const result: LeadResult = await (key ? sendLead(row.connections.url, key, row.id, row.payload) : deliver(row.connections.url, secret, row.id, row.payload)).catch((error) => {
    if (!(error instanceof SafeFetchError)) throw error;
    return { ok: false, retry: !['address', 'private', 'certificate'].includes(error.problem), message: error.message };
  });
  if (result.doNotContact) await db.rpc('suppress_from_crm', { p_connection: row.connection_id, p_prospect: row.prospect_id });
  if (result.ok) return void (await finish('sent', result.message));
  if (!result.retry || job.attempts >= MAX_ATTEMPTS) return void (await finish('failed', result.message));
  await db.update('deliveries', { id: `eq.${row.id}` }, { message: `${result.message} We will try again.` });
  throw new Retry(result.message);
}

async function runSearchJob(job: Job): Promise<void> {
  const db = tenantDb(job.tenant_id);
  const run = await db.one<{ id: string; state: string; cancelled_at: string | null; params: SearchParams; created_by: string | null }>('runs', { id: `eq.${job.target_id}`, select: 'id,state,cancelled_at,params,created_by' });
  if (!run || run.state !== 'queued' || run.cancelled_at) return;
  const result = await searchAndImport(job.tenant_id, run.created_by, run.params);
  await db.update('runs', { id: `eq.${run.id}` }, { state: 'succeeded', ...result, ended_at: new Date().toISOString() });
}

async function runEmail(job: Job): Promise<void> {
  const db = tenantDb(job.tenant_id);
  // Gone when the invitation was taken back or replaced meanwhile.
  const row = await db.one<{ id: string; to_email: string; payload_enc: string | null; status: string }>('emails', { id: `eq.${job.target_id}`, select: 'id,to_email,payload_enc,status' });
  if (!row || row.status !== 'queued') return;
  const content = decryptText(row.payload_enc ?? '');
  const result = content ? await sendEmail(row.id, row.to_email, JSON.parse(content)) : ({ ok: false, retry: false, message: 'The saved email cannot be read. Send it again.' } as const);
  if (!result.ok && result.retry && job.attempts < MAX_ATTEMPTS) throw new Retry(result.message);
  await db.update('emails', { id: `eq.${row.id}`, status: 'eq.queued' }, { status: result.ok ? 'sent' : 'failed', message: result.ok ? null : result.message, payload_enc: null, ...(result.ok ? { sent_at: new Date().toISOString() } : {}) });
  if (!result.ok) await logError('job email', result.message, job.tenant_id);
}

const RUN = { audit: runAudit, delivery: runDelivery, search: runSearchJob, email: runEmail };
/** How each kind of work is marked when every try failed. */
const GIVE_UP = {
  audit: ['audits', { status: 'failed', note: 'This did not finish after several tries.' }],
  delivery: ['deliveries', { status: 'failed', message: 'This did not finish after several tries.' }],
  search: ['runs', { state: 'failed', message: 'OpenStreetMap did not answer after several tries.' }],
  email: ['emails', { status: 'failed', message: 'This did not finish after several tries.', payload_enc: null }],
} as const;

async function runOne(job: Job): Promise<void> {
  // Only while this try still owns the job: one that was handed out again belongs to the newer worker.
  const mine = { id: `eq.${job.id}`, status: 'eq.running', attempts: `eq.${job.attempts}` };
  try {
    await RUN[job.kind](job);
    await systemDb.update('jobs', mine, { status: 'done' });
  } catch (error) {
    const final = job.attempts >= MAX_ATTEMPTS;
    const kept = await systemDb.update('jobs', mine, { status: final ? 'failed' : 'pending', run_at: new Date(Date.now() + 2 ** job.attempts * 30_000).toISOString(), last_error: String(error instanceof Error ? error.message : error).slice(0, 300) });
    if (final && kept.length) {
      const [table, patch] = GIVE_UP[job.kind];
      // A second look that failed leaves the first answer as it was.
      await tenantDb(job.tenant_id).update(table, { id: `eq.${job.target_id}`, ...(job.kind === 'audit' ? { status: 'eq.queued' } : {}) }, { ...patch, ...(job.kind === 'delivery' || job.kind === 'email' ? {} : { [job.kind === 'audit' ? 'finished_at' : 'ended_at']: new Date().toISOString() }) });
    }
    if (final || !(error instanceof Retry)) await logError(`job ${job.kind}`, error, job.tenant_id);
  }
}

/** Runs due jobs, eight at a time, until none are left or `budgetMs` is nearly used. */
export async function runDueJobs(budgetMs = 50_000): Promise<number> {
  const stopAt = Date.now() + budgetMs - 30_000; // one website check can take up to 30 seconds
  let done = 0;
  const worker = async () => {
    do {
      const [job] = await systemDb.rpc<Job[]>('claim_jobs', { p_limit: 1 });
      if (!job) return;
      await runOne(job);
      done += 1;
    } while (Date.now() < stopAt);
  };
  const results = await Promise.allSettled(Array.from({ length: 8 }, worker));
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) await logError('jobs', (failed as PromiseRejectedResult).reason);
  return done;
}
