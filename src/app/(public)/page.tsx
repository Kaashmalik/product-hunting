import { Contact } from '@/components/Contact';
import { Sample } from '@/components/Sample';
import { ButtonLink } from '@/components/ui';

const STEPS = [
  ['Find', 'Search a city for a trade on OpenStreetMap, or bring your own list. Repeats are skipped.'],
  ['Check', 'We read the home page and up to two more pages, and note what a customer would run into.'],
  ['Decide', 'Every score shows its reasons and what is not known. You accept or reject.'],
  ['Reach out', 'Write from a draft where each fact is backed by the check, add an approved proposal, and send it yourself or pass the lead to your CRM.'],
];
const PROMISES = [
  ['Unknown stays unknown', 'A website we could not read gets no score. It is never counted as a fault.'],
  ['Nothing goes out by itself', 'The app has no send button for messages. People write to people.'],
  ['No means no', 'When a business asks not to be contacted, it stays out, even if someone imports it again.'],
];

export default function Home() {
  return (
    <div className="mx-auto max-w-6xl px-6">
      <section className="grid items-center gap-12 py-12 sm:py-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]">
        <div>
          <h1 className="text-4xl font-bold leading-tight sm:text-5xl">Find businesses that need what you sell, and show them why.</h1>
          <p className="mt-6 max-w-xl text-lg text-fg-muted">For agencies and software sellers in Pakistan, the US, Canada, the UK and the Gulf. No bought contact lists, no automatic messages, no made-up claims.</p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <ButtonLink href="/signup" tone="primary" className="!h-12 !px-6">
              I have a sign-up code
            </ButtonLink>
            <p className="max-w-xs text-sm text-fg-muted">
              By invitation for now. <Contact lead="To ask for a code, write to" />
            </p>
          </div>
        </div>
        <Sample />
      </section>
      <section className="border-t border-line py-14">
        <h2 className="text-2xl font-bold">How it works</h2>
        <ol className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(([title, body], i) => (
            <li key={title}>
              <span className="grid size-8 place-items-center rounded-full bg-brand-soft font-display text-sm font-bold text-brand" aria-hidden>
                {i + 1}
              </span>
              <h3 className="mt-3 font-semibold">{title}</h3>
              <p className="mt-1 text-fg-muted">{body}</p>
            </li>
          ))}
        </ol>
      </section>
      <section className="border-t border-line py-14">
        <h2 className="text-2xl font-bold">What it will not do</h2>
        <dl className="mt-6 divide-y divide-line">
          {PROMISES.map(([title, body]) => (
            <div key={title} className="grid gap-1 py-4 sm:grid-cols-[18rem_1fr] sm:gap-8">
              <dt className="font-semibold">{title}</dt>
              <dd className="text-fg-muted">{body}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
