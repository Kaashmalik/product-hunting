import type { Metadata } from 'next';
import { Contact } from '@/components/Contact';

export const metadata: Metadata = { title: 'Help · MTK Prospect AI' };

const QUESTIONS: [string, string][] = [
  ['Where do the businesses come from?', 'From OpenStreetMap, or from a CSV file you bring. Google Maps does not allow storing its listings, so rows from it are skipped.'],
  ['What does the score mean?', 'It is out of 100. Need, seen on their website, counts for 60%. Fit with what you sell and how easily you can reach them count for 20% each. Fixed rules work it out, not AI.'],
  ['Why does a prospect have no score?', 'Their website has not been checked, or it could not be read. We leave the score empty instead of guessing.'],
  ['Why did a check fail?', 'The website may have been slow or may block tools. Open Searches and checks and try the failed ones again.'],
  ['Why can I not write a draft?', 'A draft needs an offer that fits, a check from the last 90 days, and money left in your AI limit. The page says which one is missing.'],
  ['Who can approve a proposal?', 'Owners and admins. Any change after approval makes it a draft again.'],
  ['Does the app write to anyone?', 'No. You copy a draft or print a proposal and send it yourself. Leads go to your CRM only when you press send, after a preview.'],
  ['A business asked us to stop. What do I do?', 'Reject it with “Asked not to be contacted”. It stays out for good, even if it is imported again.'],
  ['I lost my password or my phone.', 'Use “Forgot your password?” on the sign-in page, or ask an owner or admin for a link. Without your phone, sign in with one of the recovery codes you saved. If you are the owner and have neither, write to us.'],
];

export default function HelpPage() {
  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <h1 className="text-3xl font-bold">Help</h1>
      <div className="mt-6 divide-y divide-line border-y border-line">
        {QUESTIONS.map(([q, a]) => (
          <details key={q} className="py-1">
            <summary className="cursor-pointer py-3 font-medium">{q}</summary>
            <p className="pb-4 text-fg-muted">{a}</p>
          </details>
        ))}
      </div>
      <p className="mt-6 text-fg-muted">
        <Contact lead="Not here? Write to" />
      </p>
    </div>
  );
}
