import { fail, json, originOk } from '@/lib/server/api';
import { endSession } from '@/lib/server/session';

export async function POST(req: Request) {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  await endSession();
  return json({ ok: true });
}
