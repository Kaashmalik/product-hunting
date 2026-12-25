import { COUNTRY_CODES } from '@/lib/places';
import { MAX_FILE_BYTES, parseProspects } from '@/lib/prospect-import';
import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit, rateLimited } from '@/lib/server/ops';
import { SOURCE_KINDS, type ImportPreview, type ImportResult } from '@/lib/types';
import { oneOf, text } from '@/lib/validate';

export const maxDuration = 60;

/**
 * CSV import. `dryRun: true` is the preview: the database runs the same import and undoes it,
 * so the counts shown are the counts saved unless the list changes in between.
 */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    if (await rateLimited(`import:${s.tenantId}`, 60 * 60_000, 120)) return fail('Too many imports this hour. Wait a while and try again.', 429);
    // JSON escaping makes the body larger than the file.
    const body = await readJson(req, MAX_FILE_BYTES * 2);
    const dryRun = body.dryRun !== false;
    const country = oneOf(body.country, COUNTRY_CODES);
    if (typeof body.csv !== 'string' || !body.csv.trim()) return fail('Choose a CSV file.');
    if (Buffer.byteLength(body.csv) > MAX_FILE_BYTES) return fail('The file is over 900 KB. Split it into smaller files.');
    if (!country) return fail('Choose the country these businesses are in.');

    const file = parseProspects(body.csv, country, body.mapping);
    const preview = { headers: file.headers, mapping: file.mapping, sample: file.rows.slice(0, 5), skipped: file.skipped.slice(0, 20), skippedCount: file.skipped.length, warnings: file.warnings.slice(0, 20), warningCount: file.warnings.length };
    if (file.error) {
      return dryRun ? json({ ...preview, problem: file.error, created: 0, duplicates: 0, suppressed: 0, duplicateRows: [] } satisfies ImportPreview) : fail(file.error);
    }

    const kind = oneOf(body.sourceKind, SOURCE_KINDS);
    const source = text(body.sourceName, 120, 2);
    const until = kind === 'licensed' && body.rightsUntil ? String(body.rightsUntil) : null;
    if (!dryRun) {
      if (!kind) return fail('Choose where this list came from.');
      if (!source) return fail('Name the source, for example "Trade show list, March 2027".');
      if (body.rightsConfirmed !== true) return fail('Confirm that you may store and use this list.');
    }
    if (until && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until)) || until < new Date().toISOString().slice(0, 10))) return fail('Choose a last day that is today or later.');
    const db = tenantDb(s.tenantId);
    const result = await db.rpc<ImportResult>('import_prospects', {
      p_member: s.memberId,
      p_kind: kind ?? 'own_list',
      p_source: source ?? 'Preview',
      p_rows: file.rows,
      p_dry: dryRun,
      p_until: until,
    });
    if (dryRun) return json({ ...preview, problem: null, ...result } satisfies ImportPreview);
    if (result.created) await audit(s.tenantId, s.memberId, 'prospects.imported', result.importId ?? undefined, { source, created: result.created, duplicates: result.duplicates, suppressed: result.suppressed, skipped: file.skipped.length, ...(until ? { usable_until: until } : {}) });
    return json({ ...result, skippedCount: file.skipped.length });
  });
}
