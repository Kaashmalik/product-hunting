import { createHash } from 'node:crypto';
import { isIPv6 } from 'node:net';
import { dbConfigured, systemDb, tenantDb } from '@/lib/server/db';

/**
 * Audit trail, error log and rate limits. Logging is best-effort: its failure must never block the
 * action it describes. A limit is not: when it cannot be counted, the action is refused. Never pass secret values here.
 */

export type Actor = string; // member id, 'system' or 'staff'

export async function audit(tenantId: string | null, actor: Actor, action: string, target?: string, detail?: Record<string, unknown>): Promise<void> {
  if (!dbConfigured()) return;
  try {
    const row = { actor: actor.slice(0, 200), action: action.slice(0, 120), target: target?.slice(0, 200) ?? null, detail: detail ?? null };
    if (tenantId) await tenantDb(tenantId).insert('audit_log', row);
    else await systemDb.insert('audit_log', { ...row, tenant_id: null });
  } catch (error) {
    console.error('audit: could not record entry', error instanceof Error ? error.message : error);
  }
}

/**
 * A staff action. The company sees that MTK support did it; who and why stay in the staff log
 * (rows without a company). The name is what the caller typed: the shared secret cannot prove it.
 */
export async function auditStaff(req: Request, by: string, companyId: string | null, action: string, target?: string, detail: Record<string, unknown> = {}, reason?: string | null): Promise<void> {
  await audit(null, 'staff', action, target, { ...detail, by, ...(reason ? { reason } : {}), ...(companyId ? { company: companyId } : {}), network: clientIp(req) });
  if (companyId) await audit(companyId, 'staff', action, target, detail);
}

/** Records an error for the ops view and the daily alert. Message only, no payloads. */
export async function logError(source: string, error: unknown, tenantId?: string | null): Promise<void> {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  console.error(`[${source}]`, message);
  if (!dbConfigured()) return;
  try {
    await systemDb.insert('error_log', { source: source.slice(0, 80), message, tenant_id: tenantId ?? null });
  } catch {
    // nothing else to do
  }
}

/** Only for running without any database, where there is nothing to sign in to either. */
const memory = new Map<string, { count: number; resetAt: number }>();

function memoryHit(key: string, windowMs: number, max: number): boolean {
  const now = Date.now();
  const entry = memory.get(key);
  if (!entry || entry.resetAt < now) {
    memory.set(key, { count: 1, resetAt: now + windowMs });
    if (memory.size > 5_000) for (const [k, v] of memory) if (v.resetAt < now) memory.delete(k);
    return false;
  }
  entry.count += 1;
  return entry.count > max;
}

/** The database could not count, so nobody knows whether this is the first try or the thousandth. */
export class LimitsUnavailable extends Error {}
let toldAt = 0;
async function cannotCount(error: unknown): Promise<never> {
  if (Date.now() - toldAt > 60_000) {
    toldAt = Date.now();
    await logError('limits', error);
  }
  throw new LimitsUnavailable('Limits cannot be counted.');
}

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 40);

/** Whether `key` is already over `max`, without counting a hit. */
export async function limitReached(key: string, max: number): Promise<boolean> {
  const hashed = hashKey(key);
  if (dbConfigured()) {
    try {
      const row = await systemDb.one<{ count: number; reset_at: string }>('rate_limits', { key: `eq.${hashed}`, select: 'count,reset_at' });
      return Boolean(row && row.count > max && Date.parse(row.reset_at) > Date.now());
    } catch (error) {
      return cannotCount(error);
    }
  }
  const entry = memory.get(hashed);
  return Boolean(entry && entry.count > max && entry.resetAt > Date.now());
}

/** Records one hit and returns true when `key` is over `max` in the window. Keys are hashed. */
export async function rateLimited(key: string, windowMs: number, max: number): Promise<boolean> {
  const hashed = hashKey(key);
  if (dbConfigured()) {
    try {
      return await systemDb.rpc<boolean>('rate_limit_hit', { p_key: hashed, p_window_seconds: Math.ceil(windowMs / 1000), p_max: max });
    } catch (error) {
      return cannotCount(error);
    }
  }
  return memoryHit(hashed, windowMs, max);
}

/** One IPv6 connection usually owns a whole /64, so those addresses count as one network. */
export function networkOf(ip: string): string {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4 || !isIPv6(ip)) return v4 ?? ip;
  const [head, tail] = new URL(`http://[${ip.split('%')[0]}]`).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/** The visitor's network, from the header Vercel sets itself, so a visitor cannot spoof it. */
export function clientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '';
  return networkOf(req.headers.get('x-real-ip')?.trim() || forwarded || 'unknown');
}
