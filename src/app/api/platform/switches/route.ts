import { bearerProblem, fail, json, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { auditStaff } from '@/lib/server/ops';
import { SWITCHES } from '@/lib/server/switches';
import { bool, oneOf, text } from '@/lib/validate';

/** MTK staff only: stops or restarts one kind of work for every company. Queued work waits. */
export async function PATCH(req: Request) {
  const denied = await bearerProblem(req, 'PLATFORM_ADMIN_SECRET');
  if (denied) return denied;
  const body = await readJson(req);
  const name = oneOf(body.name, SWITCHES);
  const paused = bool(body.paused);
  const reason = text(body.reason, 300, 3);
  if (!name || paused === null) return fail(`Send name (${SWITCHES.join(', ')}) and paused: true or false.`);
  const by = text(body.by, 80, 2);
  if (!reason) return fail('Send a reason. It is kept in the log.');
  if (!by) return fail('Send by: your name. It is kept in the staff log.');
  await systemDb.update('platform_switches', { name: `eq.${name}` }, { paused, reason, updated_at: new Date().toISOString() });
  await auditStaff(req, by, null, paused ? 'switch.paused' : 'switch.started', name, {}, reason);
  return json({ name, paused });
}
