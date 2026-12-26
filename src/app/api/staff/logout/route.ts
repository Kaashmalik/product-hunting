import { fail, json, originOk } from '@/lib/server/api';
import { endStaffSession } from '@/lib/server/staff';

export async function POST(req: Request) {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  await endStaffSession();
  return json({ ok: true });
}
