/**
 * What an AI draft looks like and the checks it must pass before anyone sees it. Pure and
 * client-safe. The model may only state facts it can point to: every fact cites a stored
 * finding, and every number must appear in what we gave it.
 */
import type { Finding } from '@/lib/audit';

export type Evidence = { id: string; text: string };
export type Paragraph = { kind: 'fact' | 'offer' | 'ask'; text: string; evidence: string[] };
export type Draft = {
  summary: string;
  offer_id: string | null;
  subject: string;
  message: Paragraph[];
  proposal: { title: string; items: { text: string; evidence: string[] }[]; next_step: string };
  unsure: string[];
};

export const DRAFT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'offer_id', 'subject', 'message', 'proposal', 'unsure'],
  properties: {
    summary: { type: 'string', description: 'Two sentences for our own team: what we saw and why it matters to this business.' },
    offer_id: { type: ['string', 'null'], description: 'The id of the one offer that fits best, or null when none fits.' },
    subject: { type: 'string', description: 'A plain subject line under 60 characters.' },
    message: {
      type: 'array',
      description: 'The message, 3 to 5 short paragraphs, under 130 words in total.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'text', 'evidence'],
        properties: {
          kind: { type: 'string', enum: ['fact', 'offer', 'ask'], description: 'fact: says something about the business or its website. offer: what we can do. ask: greeting, question or sign-off.' },
          text: { type: 'string' },
          evidence: { type: 'array', items: { type: 'string' }, description: 'Ids of the evidence this paragraph relies on. A fact needs at least one.' },
        },
      },
    },
    proposal: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'items', 'next_step'],
      properties: {
        title: { type: 'string' },
        items: {
          type: 'array',
          description: '3 to 5 pieces of work, each fixing something in the evidence.',
          items: { type: 'object', additionalProperties: false, required: ['text', 'evidence'], properties: { text: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } } } },
        },
        next_step: { type: 'string' },
      },
    },
    unsure: { type: 'array', items: { type: 'string' }, description: 'What a person should check before sending.' },
  },
} as const;

/** The findings a draft may cite. Unknowns are left out: they are not facts. */
export const evidenceFrom = (findings: Finding[], extra: Evidence[] = []): Evidence[] => [
  ...extra,
  ...findings.filter((f) => f.status !== 'unknown').map((f) => ({ id: f.id, text: `${f.status === 'problem' ? 'Problem' : 'Fine'}: ${f.detail}` })),
];

const numbers = (s: string) => (s.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ''));

/** Why a draft must not be shown, or null when every fact is backed. `known` is everything else we gave the model. */
export function draftProblem(value: unknown, evidence: Evidence[], offerIds: string[], known: string): string | null {
  const d = value as Draft;
  const isText = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
  const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (!d || typeof d !== 'object' || !isText(d.summary, 1200) || !isText(d.subject, 200) || !Array.isArray(d.message) || !d.message.length || d.message.length > 10) return 'The draft is incomplete.';
  if (!d.proposal || !isText(d.proposal.title, 200) || !isText(d.proposal.next_step, 600) || !Array.isArray(d.proposal.items) || !d.proposal.items.length || !isIds(d.unsure)) return 'The proposal is incomplete.';
  if (d.offer_id !== null && !offerIds.includes(d.offer_id)) return 'The draft offers something you do not sell.';
  const texts = new Map(evidence.map((e) => [e.id, e.text]));
  const allowed = new Set(numbers(`${known} ${evidence.map((e) => e.text).join(' ')}`));
  const backed = (item: { text: unknown; evidence: unknown }, needsEvidence: boolean) => {
    if (!isText(item?.text, 1500) || !isIds(item.evidence) || item.evidence.some((id) => !texts.has(id))) return false;
    return !needsEvidence || item.evidence.length > 0;
  };
  if (!d.message.every((p) => ['fact', 'offer', 'ask'].includes(p?.kind) && backed(p, p.kind === 'fact'))) return 'A statement in the message has no evidence behind it.';
  if (!d.proposal.items.every((i) => backed(i, true))) return 'A proposal item has no evidence behind it.';
  const all = [d.summary, d.subject, d.proposal.title, d.proposal.next_step, ...d.message.map((p) => p.text), ...d.proposal.items.map((i) => i.text)].join(' ');
  const invented = numbers(all).find((n) => !allowed.has(n));
  if (invented) return `The draft mentions "${invented}", which is not in the evidence.`;
  if (/\[[^\]]{2,40}\]|\{\{/.test(all)) return 'The draft still has a blank to fill in.';
  return overclaims(d, new Set(texts.keys()));
}

const SITE = '(web ?site|web ?page|web address|site|web presence|online presence)';
const NO_SITE = new RegExp(`\\b(no|without an?|without any|lacks? an?|lacking an?|missing an?|((do|does|did)( not|n.?t)|cannot|can.?t) (yet |currently |even )?(have|own|has) (an?|any|your own|their own)) (\\w+ )?${SITE}\\b`, 'i');
const UNFOUND = new RegExp(`(could|can|did)( not|n.?t) (find|see|locate) (an?|any|your|their) (\\w+ )?${SITE}\\b`, 'i');
const GONE = new RegExp(`\\b${SITE}('s)? (\\w+ )?(is |has |seems |appears )?(to be )?(down|offline|gone|dead|disappeared|unreachable|no longer|does(n.?t| not) (exist|work|open|load))\\b`, 'i');

/** A claim about whether there is a website that goes further than what we know. */
function overclaims(d: Draft, ids: Set<string>): string | null {
  const said = [d.subject, d.proposal.title, d.proposal.next_step, ...d.message.map((p) => p.text), ...d.proposal.items.map((i) => i.text)].join('\n');
  // An empty field in our records is not proof, so this is never said to them, whatever the evidence.
  if (NO_SITE.test(said)) return 'The draft tells them they have no website, which we cannot know.';
  if ((UNFOUND.test(`${said}\n${d.summary}`) || NO_SITE.test(d.summary)) && !ids.has('no-website')) return 'The draft says there is no website, but the evidence does not.';
  if (GONE.test(`${said}\n${d.summary}`) && !ids.has('site-down')) return 'The draft says their website is gone, but the evidence does not.';
  return null;
}

export const messageText = (d: Draft) => d.message.map((p) => p.text.trim()).join('\n\n');
