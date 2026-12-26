import { FEATURES } from '@/lib/staff';
import { fail, json, readJson } from '@/lib/server/api';
import { staffDo, withStaff } from '@/lib/server/staff';
import { bool, oneOf } from '@/lib/validate';

/** Stops or restarts one kind of work for every company. Queued work waits. */
export function PATCH(req: Request) {
  return withStaff(req, 'switches.manage', async (s) => {
    const body = await readJson(req);
    const name = oneOf(body.name, FEATURES);
    const paused = bool(body.paused);
    if (!name || paused === null) return fail(`Send name (${FEATURES.join(', ')}) and paused: true or false.`);
    await staffDo(req, s, 'staff_set_switch', { p_name: name, p_paused: paused }, body.reason);
    return json({ name, paused });
  });
}
