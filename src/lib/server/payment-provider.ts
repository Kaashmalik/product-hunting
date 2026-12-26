import type { Currency } from '@/lib/plans';

/**
 * What a payment provider would have to do, if one is ever connected. None is, and none may be before
 * its eligibility for a Pakistani seller is confirmed in writing and the owner approves it. Staff
 * confirm payments by hand (`staff_record_payment`, migration 0011), and that stays possible.
 *
 * Rules for an adapter: the provider's page takes the card, never this app. An event counts only when
 * its signature fits the raw text. Its `id` becomes the payment's reference, which the database accepts
 * once, so a repeated event changes nothing. Amount and currency must equal the invoice's open amount;
 * anything else waits for staff. The records here decide access, not the provider.
 */
export interface PaymentProvider {
  name: string;
  checkout(invoice: { id: string; number: string; open: number; currency: Currency }, returnTo: string): Promise<{ url: string }>;
  /** null when the signature is wrong or the event is not about money. */
  read(headers: Headers, rawBody: string): Promise<ProviderEvent | null>;
  refund(paymentId: string, amount: number): Promise<{ id: string }>;
}
export type ProviderEvent = { id: string; type: 'paid' | 'refunded' | 'disputed'; invoiceId: string; amount: number; currency: Currency };
