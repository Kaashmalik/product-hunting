/** Row shapes as stored in Postgres. Types only, safe in client components. Never add secret columns here. */

import type { AuditOutcome, Finding, Look, WebsiteSearch } from '@/lib/audit';
import type { CrmStage } from '@/lib/crm-events';
import type { Concept } from '@/lib/concept';
import type { Draft, Evidence } from '@/lib/draft';
import type { Currency, InvoiceLine, Limits, PlanId, PlanStatus } from '@/lib/plans';
import type { PriceCurrency, Proposal, ProposalState } from '@/lib/proposal';
import type { ScoreDetail } from '@/lib/score';
import type { Mapping, ParsedRow, RowNote } from '@/lib/prospect-import';

export type Tenant = {
  id: string;
  name: string;
  slug: string;
  country: string;
  timezone: string;
  plan: PlanId;
  plan_status: PlanStatus;
  /** Set by staff; ask limitsFor() in plans.ts. */
  limits: Partial<Limits>;
  active_since: string | null;
  sender_name: string | null;
  sender_about: string | null;
  sender_address: string | null;
  ai_daily_cents: number;
  ai_monthly_cents: number;
  require_two_step: boolean;
  created_at: string;
};

export const PROSPECT_STATUSES = ['new', 'researching', 'review', 'qualified', 'rejected'] as const;
export type ProspectStatus = (typeof PROSPECT_STATUSES)[number];

/** Set by hand. Accepting or rejecting goes through a review with a reason. */
export const OPEN_STATUSES = ['new', 'researching', 'review'] as const;
export const OUTCOMES = ['none', 'contacted', 'replied', 'meeting', 'won', 'lost'] as const;
export type Outcome = (typeof OUTCOMES)[number];

export const REVIEW_REASONS = {
  accept: { good_fit: 'Good fit, clear need', worth_a_try: 'Worth a try' },
  reject: { no_need: 'Their website is fine', wrong_business: 'Wrong kind of business', closed: 'Closed or moved', bad_data: 'Wrong details', no_contact: 'Asked not to be contacted', other: 'Something else' },
} as const;

export const SOURCE_KINDS = ['own_list', 'licensed', 'openstreetmap'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export const SOURCE_LABELS: Record<SourceKind, string> = {
  own_list: 'Our own list',
  licensed: 'Bought or licensed data',
  openstreetmap: 'OpenStreetMap',
};

export type Prospect = {
  id: string;
  name: string;
  website: string | null;
  /** What an imported list gave as their website when it was not a web address. */
  website_note: string | null;
  /** They asked not to be contacted: website, phone, email and address were left out. */
  contact_hidden?: true;
  domain: string | null;
  phone_e164: string | null;
  email: string | null;
  industry: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  address: string | null;
  trade: string | null;
  status: ProspectStatus;
  opportunity: number | null;
  confidence: number | null;
  score_detail: ScoreDetail | null;
  audit_id: string | null;
  audited_at: string | null;
  outcome: Outcome;
  tags: string[];
  assigned_to: string | null;
  crm_stage: CrmStage | null;
  crm_stage_at: string | null;
  created_at: string;
  updated_at: string;
  imports: { source_name: string; source_kind: SourceKind; rights_until?: string | null } | null;
};

export type ImportResult = {
  importId: string | null;
  created: number;
  duplicates: number;
  /** On the do-not-contact list, so left out. */
  suppressed: number;
  /** The first 20 only. */
  duplicateRows: { line: number; name: string; matches: string }[];
};

export type ImportPreview = Omit<ImportResult, 'importId'> & {
  headers: string[];
  mapping: Mapping;
  sample: ParsedRow[];
  skipped: RowNote[];
  skippedCount: number;
  warnings: RowNote[];
  warningCount: number;
  /** Why nothing can be imported yet, or null. */
  problem: string | null;
};

export type Offer = { id: string; name: string; description: string; url: string | null; trades: string[]; countries: string[]; price_min: number | null; price_max: number | null; currency: PriceCurrency | null };
export type Audit = { id: string; status: 'queued' | 'done' | 'failed' | 'cancelled'; outcome: AuditOutcome | null; final_url: string | null; note: string | null; findings: Finding[]; pages: string[]; looks: Look[]; searches: WebsiteSearch[]; created_at: string; finished_at: string | null };
export type Review = { id: string; decision: 'accept' | 'reject'; reason: string; note: string | null; opportunity: number | null; country: string | null; created_at: string; prospect_id: string; members: { name: string } | null };
export type Connection = { id: string; kind: 'mtk_crm' | 'webhook'; name: string; url: string; created_at: string; /** Do-not-contact marks this CRM has not taken yet. */ waiting?: number };
export type Delivery = { id: string; connection_id: string; status: 'pending' | 'sent' | 'failed'; message: string | null; created_at: string; sent_at: string | null };
export type DraftRow = { id: string; content: Draft; evidence: Evidence[]; created_at: string };
export type ConceptRow = { id: string; content: Concept; views: number; expires_at: string; revoked_at: string | null; created_at: string; url: string | null };
export type InvoiceRow = { id: string; number: string; kind: 'arrears' | 'first' | 'renewal' | 'upgrade'; period_start: string | null; period_end: string | null; due_on: string | null; currency: Currency; lines: InvoiceLine[]; total: number; status: 'open' | 'paid' | 'void'; created_at: string };

/** One place where the signed-in person is signed in. */
export type DeviceRow = { id: string; device: string; created_at: string; last_seen_at: string; current: boolean };
export type Person = { id: string; name: string };
export type Note = { id: string; body: string; member_id: string | null; created_at: string };
export type Task = { id: string; prospect_id: string; title: string; due_on: string | null; assigned_to: string | null; done_at: string | null; created_at: string; prospects?: { name: string } | null };
export type SavedView = { id: string; name: string; filters: Record<string, string> };
export type ProposalRow = { id: string; prospect_id: string; content: Proposal; state: ProposalState; version: number; created_by: string | null; approved_by: string | null; approved_at: string | null; created_at: string; updated_at: string; prospects?: { name: string } | null };

export type ProspectDetails = {
  prospect: Prospect;
  audit: Audit | null;
  checking: boolean;
  reviews: Review[];
  deliveries: Delivery[];
  connections: Pick<Connection, 'id' | 'kind' | 'name'>[];
  mtkCrmOn: boolean;
  drafts: DraftRow[];
  concepts: ConceptRow[];
  aiReady: boolean;
  notes: Note[];
  tasks: Task[];
  proposals: Pick<ProposalRow, 'id' | 'content' | 'state' | 'updated_at'>[];
  /** Everyone who can be given work, plus names for older records. */
  people: (Person & { active: boolean })[];
  suppressed: boolean;
  tagNames: string[];
};

export type Overview = {
  total: number;
  added: number;
  checked: number;
  reviewed: number;
  accepted: number;
  aiMicros: number;
  aiMonthMicros: number;
  checksMonth: number;
  toReview: number;
  unchecked: number;
  proposalsWaiting: number;
  sendsFailed: number;
  offers: number;
  weeks: { start: string; added: number; accepted: number }[];
};
