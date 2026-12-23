import Link from 'next/link';
import { Logo } from '@/components/ui';

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-6 py-5">
        <Link href="/" aria-label="MTK Prospect AI home">
          <Logo />
        </Link>
        <Link href="/login" className="inline-flex h-10 items-center rounded-[10px] border border-line-strong px-4 text-sm font-medium hover:bg-muted">
          Sign in
        </Link>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="mx-auto flex w-full max-w-5xl flex-wrap gap-5 px-6 py-8 text-sm text-fg-muted">
        <span className="flex-1">MTK Prospect AI by MTK Codex</span>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/bot">About our website checks</Link>
      </footer>
    </div>
  );
}
