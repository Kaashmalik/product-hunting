import { bearerOk, fail, json, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { SWITCHES } from '@/lib/server/switches';
import { bool, oneOf, text } from '@/lib/validate';

/** MTK staff only: stops or restarts one kind of work for every company. Queued work waits. */
export async function PATCH(req: Request) {
  if (!bearerOk(req, 'PLATFORM_ADMIN_SECRET')) return fail('Not allowed.', 401);
  const body = await readJson(req);
  const name = oneOf(body.name, SWITCHES);
  const paused = bool(body.paused);
  const reason = text(body.reason, 300, 3);
  if (!name || paused === null) return fail(`Send name (${SWITCHES.join(', ')}) and paused: true or false.`);
  if (!reason) return fail('Send a reason. It is kept in the log.');
  await systemDb.update('platform_switches', { name: `eq.${name}` }, { paused, reason, updated_at: new Date().toISOString() });
  await audit(null, 'system', paused ? 'switch.paused' : 'switch.started', name, { reason });
  return json({ name, paused });
}
