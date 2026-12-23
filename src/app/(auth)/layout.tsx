import Link from 'next/link';
import { Logo } from '@/components/ui';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 inline-block" aria-label="MTK Prospect AI home">
          <Logo />
        </Link>
        <div className="rounded-[20px] border border-line bg-elevated p-6 shadow-card sm:p-8">{children}</div>
      </div>
    </main>
  );
}
