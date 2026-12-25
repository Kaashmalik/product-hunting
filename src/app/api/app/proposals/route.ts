import type { DraftRow, Offer, Prospect, ProposalRow } from '@/lib/types';
import { MARKETS } from '@/lib/markets';
import { COUNTRY_CODES } from '@/lib/places';
import { cleanProposal, type Proposal } from '@/lib/proposal';
import { can } from '@/lib/roles';
import { fail, isSuppressed, json, planBlock, readJson, SUPPRESSED, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { int, oneOf, uuid } from '@/lib/validate';

/** Starts a proposal, from the newest AI draft when there is one. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const blocked = planBlock(s);
    if (blocked) return fail(blocked, 402);
    const id = uuid((await readJson(req)).prospectId);
    if (!id) return fail('Choose a prospect.');
    const db = tenantDb(s.tenantId);
    const [p, draft] = await Promise.all([db.one<Prospect>('prospects', { id: `eq.${id}` }), db.one<DraftRow>('drafts', { prospect_id: `eq.${id}`, order: 'created_at.desc' })]);
    if (!p) return fail('That prospect was not found.', 404);
    if (p.status !== 'qualified') return fail('Accept the prospect before writing a proposal.', 409);
    if (await isSuppressed(s, id)) return fail(SUPPRESSED, 409);
    const country = oneOf(p.country, COUNTRY_CODES);
    const d = draft?.content;
    const content: Proposal = {
      title: (d?.proposal.title ?? `Proposal for ${p.name}`).slice(0, 120),
      intro: d ? d.message.filter((m) => m.kind === 'fact').map((m) => m.text).join('\n\n').slice(0, 2000) : '',
      items: d ? d.proposal.items.slice(0, 12).map((i) => ({ text: i.text.slice(0, 500), offer_id: null, price: null })) : [{ text: '', offer_id: null, price: null }],
      currency: country ? MARKETS[country].currency : 'USD',
      next_step: (d?.proposal.next_step ?? 'Reply to this message to agree a start date.').slice(0, 600),
      valid_until: null,
    };
    const [row] = await db.insert<{ id: string }>('proposals', { prospect_id: id, content, created_by: s.memberId });
    await audit(s.tenantId, s.memberId, 'proposal.started', id);
    return json({ id: row.id });
  });
}

/**
 * `save` keeps an edit and makes it a draft again. `ask` sends it for approval. `approve` and
 * `return` are for owners and admins. Every action names the version on screen, so nobody
 * approves or overwrites something they have not seen.
 */
export function PATCH(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    const version = int(body.version, 1, 1_000_000);
    const action = oneOf(body.action, ['save', 'ask', 'approve', 'return'] as const);
    if (!id || !version || !action) return fail('Reload the page and try again.');
    const db = tenantDb(s.tenantId);
    const row = await db.one<ProposalRow>('proposals', { id: `eq.${id}` });
    if (!row) return fail('That proposal was not found.', 404);
    const stale = 'Someone else changed this proposal. Reload to see the newest version.';
    if (row.version !== version) return fail(stale, 409);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (action === 'return') {
      if (!can(s.role, 'proposals.approve')) return fail('Only an owner or admin can do this.', 403);
      if (row.state === 'draft') return fail('This is already a draft.', 409);
      Object.assign(patch, { state: 'draft', approved_by: null, approved_at: null });
    } else {
      const content = cleanProposal(action === 'save' ? ((body.content ?? {}) as Record<string, unknown>) : row.content, await db.select<Offer>('offers'));
      if (typeof content === 'string') return fail(content);
      if (action === 'save') Object.assign(patch, { content, version: version + 1, state: 'draft', approved_by: null, approved_at: null });
      else {
        if (await isSuppressed(s, row.prospect_id)) return fail(SUPPRESSED, 409);
        if (action === 'ask') {
          if (row.state !== 'draft') return fail('This was already sent for approval.', 409);
          patch.state = 'review';
        } else {
          if (!can(s.role, 'proposals.approve')) return fail('Only an owner or admin can approve a proposal.', 403);
          if (row.state === 'approved') return fail('This is already approved.', 409);
          Object.assign(patch, { state: 'approved', approved_by: s.memberId, approved_at: new Date().toISOString() });
        }
      }
    }
    if (!(await db.update('proposals', { id: `eq.${id}`, version: `eq.${version}`, state: `eq.${row.state}` }, patch)).length) return fail(stale, 409);
    await audit(s.tenantId, s.memberId, `proposal.${{ save: 'saved', ask: 'sent_for_approval', approve: 'approved', return: 'returned' }[action]}`, row.prospect_id, { version: action === 'save' ? version + 1 : version });
    return json({ version: action === 'save' ? version + 1 : version });
  });
}

export function DELETE(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const id = uuid((await readJson(req)).id);
    const db = tenantDb(s.tenantId);
    const row = id ? await db.one<ProposalRow>('proposals', { id: `eq.${id}` }) : null;
    if (!row) return fail('That proposal was not found.', 404);
    if (row.state === 'approved' && !can(s.role, 'proposals.approve')) return fail('Only an owner or admin can delete an approved proposal.', 403);
    await db.remove('proposals', { id: `eq.${id}` });
    await audit(s.tenantId, s.memberId, 'proposal.deleted', row.prospect_id, { title: row.content.title });
    return json({ ok: true });
  });
}
