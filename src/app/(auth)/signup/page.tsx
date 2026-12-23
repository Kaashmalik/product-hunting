import type { Metadata } from 'next';
import { SignupForm } from '@/components/auth/AuthForms';

export const metadata: Metadata = { title: 'Create your company · MTK Prospect AI' };

export default function SignupPage() {
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">Create your company</h1>
      <p className="mb-6 text-sm text-fg-muted">For invited companies during the pilot. You need a sign-up code from MTK Codex.</p>
      <SignupForm />
    </>
  );
}
