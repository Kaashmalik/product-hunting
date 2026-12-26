import type { Metadata } from 'next';
import AuthLayout from '@/app/(auth)/layout';

export const metadata: Metadata = { title: 'MTK staff', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function DoorLayout({ children }: { children: React.ReactNode }) {
  return <AuthLayout>{children}</AuthLayout>;
}
