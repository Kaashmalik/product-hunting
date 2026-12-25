import { ScoreCard } from '@/components/prospects/Evidence';
import { Chip } from '@/components/ui';
import { analysePage } from '@/lib/audit';
import { scoreProspect } from '@/lib/score';
import type { Prospect } from '@/lib/types';

/** A made-up website, put through the real checks and the real scoring rules, so the sample cannot drift from the product. */
const HTML = `<html><head><title>Home</title></head><body><h1>Riverside Plumbing</h1><a href="/contact">Contact</a><p>${'Pipes, taps and boilers repaired across the city. '.repeat(12)}</p><footer>Copyright 2019</footer></body></html>`;

export function Sample() {
  const findings = analysePage({ url: 'https://riverside-plumbing.example/', html: HTML, headers: {}, ms: 900, whatsappMarket: false, now: new Date('2026-12-24') });
  const score = scoreProspect({ country: 'US', trade: 'plumbing', phone_e164: '+17135550142', email: null }, 'checked', findings, [{ trades: [], countries: [] }]);
  const shown = [...findings.filter((f) => f.status === 'problem').sort((a, b) => b.weight - a.weight).slice(0, 3), ...findings.filter((f) => f.status === 'good').slice(0, 1)];
  return (
    <figure>
      <figcaption className="mb-3 text-sm text-fg-muted">
        <strong className="font-semibold text-fg">Riverside Plumbing, Houston.</strong> A made-up business, scored by the real rules.
      </figcaption>
      <ScoreCard p={{ opportunity: score.opportunity, confidence: score.confidence, score_detail: { ...score.detail, reasons: [] } } as unknown as Prospect} />
      <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-elevated px-4 text-sm sm:px-5">
        {shown.map((f) => (
          <li key={f.id} className="flex gap-3 py-3">
            <span className="w-16 shrink-0">
              <Chip tone={f.status === 'good' ? 'brand' : 'attention'}>{f.status === 'good' ? 'Fine' : 'Problem'}</Chip>
            </span>
            <span>
              <span className="font-medium">{f.label}.</span> <span className="text-fg-muted">{f.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
