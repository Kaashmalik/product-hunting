import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { ForgotForm } from '@/components/auth/AuthForms';
import { emailReady } from '@/lib/server/mail';

export const metadata: Metadata = { title: 'Forgot your password? · MTK Prospect AI' };

export default async function ForgotPage() {
  await connection(); // the email settings are read when the page is asked for, not when it is built
  return (
    <>
      <h1 className="mb-2 text-2xl font-bold">Forgot your password?</h1>
      {emailReady() ? (
        <ForgotForm />
      ) : (
        <p className="text-sm text-fg-muted">Ask your company’s owner or an admin for a new password link. They can make one under Settings, Team. If you are the owner, contact MTK support.</p>
      )}
      <Link href="/login" className="mt-6 inline-block text-sm font-semibold text-brand">
        Back to sign in
      </Link>
    </>
  );
}
