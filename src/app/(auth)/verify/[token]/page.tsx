import type { Metadata } from 'next';
import { VerifyForm } from '@/components/auth/AuthForms';

export const metadata: Metadata = { title: 'Confirm your email address · MTK Prospect AI', referrer: 'no-referrer' };

export default async function VerifyPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <>
      <h1 className="mb-2 text-2xl font-bold">Confirm your email address</h1>
      <VerifyForm token={(await params).token} />
    </>
  );
}
