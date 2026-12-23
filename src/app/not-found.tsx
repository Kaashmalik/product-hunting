import type { Metadata } from 'next';
import Link from 'next/link';
import { Logo } from '@/components/ui';

export const metadata: Metadata = { title: 'Page not found · MTK Prospect AI' };

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="max-w-md text-center">
        <Link href="/" className="mb-8 inline-block" aria-label="MTK Prospect AI home">
          <Logo />
        </Link>
        <h1 className="text-2xl font-bold">This page does not exist</h1>
        <p className="mt-2 text-fg-muted">Check the link, or go back to your prospects.</p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/app/prospects" className="rounded-[10px] bg-cta px-4 py-2.5 text-sm font-semibold text-on-cta hover:bg-cta-hover">
            Open prospects
          </Link>
          <Link href="/" className="rounded-[10px] border border-line-strong px-4 py-2.5 text-sm font-semibold hover:bg-muted">
            Home
          </Link>
        </div>
      </div>
    </main>
  );
}
