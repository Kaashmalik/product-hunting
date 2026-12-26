import type { Metadata } from 'next';
import { LoginForm } from '@/components/auth/AuthForms';

export const metadata: Metadata = { title: 'Sign in · MTK Prospect AI' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { changed } = await searchParams;
  return (
    <>
      <h1 className="mb-6 text-2xl font-bold">Sign in</h1>
      {changed && (
        <p role="status" className="mb-4 rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent">
          Your password was changed. Sign in with the new one.
        </p>
      )}
      <LoginForm />
    </>
  );
}
