/** Row shapes as stored in Postgres. Types only, safe in client components. Never add secret columns here. */

import type { AuditOutcome, Finding } from '@/lib/audit';
import type { Concept } from '@/lib/concept';
import type { Draft, Evidence } from '@/lib/draft';
import type { Currency, InvoiceLine, PlanId, PlanStatus } from '@/lib/plans';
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
  active_since: string | null;
  sender_name: string | null;
  sender_about: string | null;
  sender_address: string | null;
  ai_daily_cents: number;
  ai_monthly_cents: number;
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
  created_at: string;
  imports: { source_name: string; source_kind: SourceKind } | null;
};

export type ImportResult = {
  importId: string | null;
  created: number;
  duplicates: number;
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

export type Offer = { id: string; name: string; description: string; url: string | null; trades: string[]; countries: string[] };
export type Audit = { id: string; status: 'queued' | 'done' | 'failed'; outcome: AuditOutcome | null; final_url: string | null; note: string | null; findings: Finding[]; created_at: string; finished_at: string | null };
export type Review = { id: string; decision: 'accept' | 'reject'; reason: string; note: string | null; opportunity: number | null; country: string | null; created_at: string; prospect_id: string; members: { name: string } | null };
export type Connection = { id: string; kind: 'mtk_crm' | 'webhook'; name: string; url: string; created_at: string };
export type Delivery = { id: string; connection_id: string; status: 'pending' | 'sent' | 'failed'; message: string | null; created_at: string; sent_at: string | null };
export type DraftRow = { id: string; content: Draft; evidence: Evidence[]; created_at: string };
export type ConceptRow = { id: string; content: Concept; views: number; expires_at: string; revoked_at: string | null; created_at: string; url: string | null };
export type InvoiceRow = { id: string; number: string; period_start: string; period_end: string; currency: Currency; lines: InvoiceLine[]; total: number; status: 'open' | 'paid' | 'void'; created_at: string };

export type ProspectDetails = {
  prospect: Prospect;
  audit: Audit | null;
  checking: boolean;
  reviews: Review[];
  deliveries: Delivery[];
  connections: Pick<Connection, 'id' | 'kind' | 'name'>[];
  drafts: DraftRow[];
  concepts: ConceptRow[];
  aiReady: boolean;
};
