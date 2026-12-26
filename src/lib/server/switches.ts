import { FEATURE_NAMES, type Feature } from '@/lib/staff';
import { systemDb, tenantDb } from '@/lib/server/db';

/**
 * Staff can stop one kind of work for every company (platform_switches) or leave it out for one
 * (company_features). Asked when work is requested; claim_jobs asks again when it runs.
 * Returns the message to show, or null.
 */
export async function pausedMessage(name: Feature, tenantId?: string): Promise<string | null> {
  const [[row], off] = await Promise.all([
    systemDb.select<{ paused: boolean }>('platform_switches', { name: `eq.${name}`, select: 'paused' }),
    tenantId ? tenantDb(tenantId).one('company_features', { name: `eq.${name}`, enabled: 'eq.false', select: 'name' }) : null,
  ]);
  const label = FEATURE_NAMES[name];
  if (off) return `${label} ${name === 'search' ? 'is' : 'are'} not part of your plan. Contact MTK to add ${name === 'search' ? 'it' : 'them'}.`;
  return row?.paused ? `${label} ${name === 'search' ? 'is' : 'are'} paused by MTK for now. Nothing you saved is affected. Try again later.` : null;
}
