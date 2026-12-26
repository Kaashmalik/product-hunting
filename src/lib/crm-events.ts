/** Deal stages a CRM may report back (docs/WEBHOOK.md), and the step of our own funnel each one means. */
import type { Outcome } from '@/lib/types';

export const CRM_STAGES = {
  contacted: { label: 'Contacted', outcome: 'contacted' },
  replied: { label: 'Replied', outcome: 'replied' },
  meeting: { label: 'Meeting', outcome: 'meeting' },
  proposal: { label: 'Proposal sent', outcome: 'meeting' },
  negotiation: { label: 'Negotiation', outcome: 'meeting' },
  won: { label: 'Won', outcome: 'won' },
  onboarding: { label: 'Onboarding', outcome: 'won' },
  lost: { label: 'Lost', outcome: 'lost' },
} as const satisfies Record<string, { label: string; outcome: Outcome }>;
export type CrmStage = keyof typeof CRM_STAGES;
export const CRM_STAGE_IDS = Object.keys(CRM_STAGES) as CrmStage[];

/**
 * Nothing goes to the MTK CRM yet. It keeps its own do-not-contact list, and neither system can ask
 * the other's, so someone who said no in one could be sent on from the other. Take this out only
 * together with a check of both lists right before each send.
 */
export const MTK_CRM_OFF = 'Not sent: sending to the MTK CRM is off until both systems check each other’s do-not-contact list.';
