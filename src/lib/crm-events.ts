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

/** The note on a rejection the CRM reported (suppress_from_crm, migration 0013). No person here made it. */
export const CRM_SAID_NO = 'Reported by the CRM.';

/** Shown while `MTK_CRM_SENDING` is not "on" (server/mtk-crm.ts). */
export const MTK_CRM_OFF = 'Not sent: sending to the MTK CRM is turned off.';
