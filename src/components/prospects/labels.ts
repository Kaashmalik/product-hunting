import type { AuditOutcome } from '@/lib/audit';
import type { Outcome, ProspectStatus } from '@/lib/types';

export const STATUS_LABELS: Record<ProspectStatus, string> = { new: 'New', researching: 'Researching', review: 'In review', qualified: 'Accepted', rejected: 'Rejected' };
export const OUTCOME_LABELS: Record<Outcome, string> = { none: 'Not contacted', contacted: 'Contacted', replied: 'Replied', meeting: 'Meeting', won: 'Won', lost: 'Lost' };
export const AUDIT_LABELS: Record<AuditOutcome, string> = {
  checked: 'Website checked',
  unlisted: 'No website in our records',
  no_website: 'Searched, no website found',
  dead: 'Web address does not exist',
  verifying: 'Not found once, second look planned',
  lookup_failed: 'Could not be reached',
  provider_unavailable: 'Name service did not answer',
  insecure: 'No secure connection',
  bad_certificate: 'Broken security certificate',
  not_allowed: 'Asks tools to stay out',
  unknown: 'Not enough evidence',
};
/** What one attempt to open a website gave. A number is the website's own answer. */
export const LOOK_LABELS: Record<string, string> = { dns_missing: 'no such address', no_address: 'the name exists, without an address', dns: 'the name service did not answer', timeout: 'took too long', network: 'could not be reached', certificate: 'the security certificate is not valid', too_big: 'the page is too large', redirects: 'redirects too often', address: 'not a public web address', private: 'not a public web address' };
export const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
