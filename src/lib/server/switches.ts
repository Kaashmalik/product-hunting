import { systemDb } from '@/lib/server/db';

/** Staff can stop one kind of work for every company (platform_switches). Asked when work is requested and again when it runs. */
export const SWITCHES = ['search', 'checks', 'ai', 'crm', 'concepts'] as const;
export type Switch = (typeof SWITCHES)[number];

const NAMES: Record<Switch, string> = { search: 'Business search is', checks: 'Website checks are', ai: 'AI drafts are', crm: 'CRM sends are', concepts: 'Concept pages are' };

/** The message to show when MTK has paused this, or null. */
export async function pausedMessage(name: Switch): Promise<string | null> {
  const [row] = await systemDb.select<{ paused: boolean }>('platform_switches', { name: `eq.${name}`, select: 'paused' });
  return row?.paused ? `${NAMES[name]} paused by MTK for now. Nothing you saved is affected. Try again later.` : null;
}
