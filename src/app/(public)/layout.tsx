import Link from 'next/link';
import { ButtonLink, Logo } from '@/components/ui';

const LINKS = [
  ['/pricing', 'Plans'],
  ['/security', 'Security'],
  ['/help', 'Help'],
] as const;

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-6 py-5">
        <Link href="/" aria-label="MTK Prospect AI home" className="me-auto">
          <Logo />
        </Link>
        <nav aria-label="Main" className="order-last flex w-full gap-6 text-sm sm:order-none sm:w-auto">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} className="py-1 text-fg-muted hover:text-fg">
              {label}
            </Link>
          ))}
        </nav>
        <ButtonLink href="/login">Sign in</ButtonLink>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="mx-auto w-full max-w-6xl px-6">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line py-8 text-sm text-fg-muted">
        <span className="w-full sm:w-auto sm:flex-1">MTK Prospect AI by MTK Codex</span>
        {[...LINKS, ['/privacy', 'Privacy'], ['/terms', 'Terms'], ['/bot', 'About our website checks']].map(([href, label]) => (
          <Link key={href} href={href} className="py-1 hover:text-fg">
            {label}
          </Link>
        ))}
        </div>
      </footer>
    </div>
  );
}
