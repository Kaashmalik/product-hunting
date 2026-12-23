import type { AuditOutcome } from '@/lib/audit';
import type { Outcome, ProspectStatus } from '@/lib/types';

export const STATUS_LABELS: Record<ProspectStatus, string> = { new: 'New', researching: 'Researching', review: 'In review', qualified: 'Accepted', rejected: 'Rejected' };
export const OUTCOME_LABELS: Record<Outcome, string> = { none: 'Not contacted', contacted: 'Contacted', replied: 'Replied', meeting: 'Meeting', won: 'Won', lost: 'Lost' };
export const AUDIT_LABELS: Record<AuditOutcome, string> = {
  checked: 'Website checked',
  no_website: 'No website of their own',
  dead: 'Web address does not exist',
  insecure: 'No secure connection',
  bad_certificate: 'Broken security certificate',
  not_allowed: 'Asks tools to stay out',
  unknown: 'Could not be checked',
};
export const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
