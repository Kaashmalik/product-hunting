import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { LOOKS, type Concept } from '@/lib/concept';
import { systemDb } from '@/lib/server/db';
import { rateLimited } from '@/lib/server/ops';
import { pausedMessage } from '@/lib/server/switches';
import { hashToken } from '@/lib/server/session';

export const metadata: Metadata = { title: 'Website concept', description: 'A private design concept.', robots: { index: false, follow: false }, referrer: 'no-referrer', openGraph: { title: 'Website concept', description: 'A private design concept.' } };

type Opened = { content: Concept; business: string; phone: string | null; city: string | null; by: string; expiresAt: string };

/** A private concept page. Text only, from the database; React escapes all of it. No forms and nothing to submit. */
export default async function ConceptPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[\w-]{40,60}$/.test(token)) notFound();
  const h = await headers();
  if (await rateLimited(`concept:${h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',')[0] ?? ''}`, 60_000, 60)) notFound();
  if (await pausedMessage('concepts')) notFound();
  const page = await systemDb.rpc<Opened | null>('open_concept', { p_hash: hashToken(token) });
  if (!page) notFound();
  const { content: c, business, phone, city, by } = page;
  const look = LOOKS[c.look] ?? LOOKS.evergreen;
  const button = { background: look.accent, color: look.onAccent };
  return (
    <div style={{ background: look.page, color: look.ink }} className="min-h-dvh">
      <p className="bg-black px-4 py-2 text-center text-xs text-white">
        Design concept prepared by {by} for {business}. This is not the official website of {business}, and the buttons do nothing.
      </p>
      <header className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-5">
        <span className="font-display text-lg font-bold">{business}</span>
        {phone && <span className="text-sm font-semibold">{phone}</span>}
      </header>
      <main>
        <section className="mx-auto max-w-5xl px-6 py-16 sm:py-24">
          <h1 className="max-w-3xl text-4xl font-bold sm:text-6xl">{c.headline}</h1>
          <p className="mt-5 max-w-xl text-lg opacity-85">{c.intro}</p>
          <span aria-hidden style={button} className="mt-8 inline-block rounded-xl px-6 py-3 font-semibold">
            {c.button}
          </span>
        </section>
        <section style={{ background: look.soft }}>
          <div className="mx-auto max-w-5xl px-6 py-14">
            <h2 className="text-2xl font-bold">What we do</h2>
            <ul className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {c.services.map((s) => (
                <li key={s.title} style={{ background: look.page }} className="rounded-2xl p-5">
                  <h3 className="font-semibold">{s.title}</h3>
                  <p className="mt-1 text-sm opacity-80">{s.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>
      <footer className="mx-auto max-w-5xl px-6 py-10 text-sm opacity-75">
        {business}
        {city && `, ${city}`}. Concept only; this link ends on {new Date(page.expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.
      </footer>
    </div>
  );
}
