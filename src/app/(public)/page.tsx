import Link from 'next/link';
import { Contact } from '@/components/Contact';

const STEPS = [
  ['Find', 'Search a city for a trade on OpenStreetMap, or bring your own list. Repeats are skipped.'],
  ['Check', 'We open each website once and note what a customer would run into, with the evidence.'],
  ['Decide', 'Every score shows its reasons and what is not known. You accept or reject.'],
  ['Reach out', 'Get a draft where each fact is backed by the check. You send it yourself, or pass the lead to your CRM.'],
];

export default function Home() {
  return (
    <div className="mx-auto max-w-5xl px-6">
      <section className="py-16 sm:py-24">
        <h1 className="max-w-3xl text-4xl font-bold sm:text-6xl">Find businesses that need what you sell, and show them why.</h1>
        <p className="mt-6 max-w-2xl text-lg text-fg-muted">For agencies and software sellers in Pakistan, the US, Canada, the UK and the Gulf. No bought contact lists, no automatic messages, no made-up claims.</p>
        <div className="mt-8 flex flex-wrap items-center gap-4">
          <Link href="/signup" className="inline-flex h-12 items-center rounded-[10px] bg-cta px-6 font-semibold text-on-cta hover:bg-cta-hover">
            I have a sign-up code
          </Link>
          <p className="text-sm text-fg-muted">
            By invitation for now. <Contact lead="To ask for a code, write to" />
          </p>
        </div>
      </section>
      <section className="pb-20">
        <h2 className="text-2xl font-bold">How it works</h2>
        <ol className="mt-6 grid gap-8 sm:grid-cols-2">
          {STEPS.map(([title, body]) => (
            <li key={title} className="border-t border-line-strong pt-4">
              <h3 className="font-semibold">{title}</h3>
              <p className="mt-1 text-fg-muted">{body}</p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
