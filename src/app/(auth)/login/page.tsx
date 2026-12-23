import type { Metadata } from 'next';
import { LoginForm } from '@/components/auth/AuthForms';

export const metadata: Metadata = { title: 'Sign in · MTK Prospect AI' };

export default function LoginPage() {
  return (
    <>
      <h1 className="mb-6 text-2xl font-bold">Sign in</h1>
      <LoginForm />
    </>
  );
}
