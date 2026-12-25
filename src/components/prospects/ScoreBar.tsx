import { WEIGHTS, type ScoreDetail } from '@/lib/score';

const PARTS = [
  { key: 'need', label: 'Need' },
  { key: 'fit', label: 'Fit' },
  { key: 'reach', label: 'Reach' },
] as const;

/**
 * The score as it is built: each part is as wide as its weight and filled as far as it scored.
 * A part we know nothing about is hatched, never empty, because unknown is not zero.
 */
export function ScoreBar({ detail, labels = false }: { detail: Pick<ScoreDetail, 'need' | 'fit' | 'reach'>; labels?: boolean }) {
  const say = PARTS.map(({ key, label }) => `${label} ${detail[key] === null ? 'not known' : `${detail[key]} of 100, ${WEIGHTS[key]}% of the score`}`).join('. ');
  return (
    <div role="img" aria-label={say} className="w-full">
      <div className={`flex gap-0.5 ${labels ? 'h-3' : 'h-1.5'}`}>
        {PARTS.map(({ key }) => (
          <span key={key} className="overflow-hidden rounded-[3px] bg-muted" style={{ width: `${WEIGHTS[key]}%` }}>
            {detail[key] === null ? <span className="hatch block h-full" /> : <span className="fill-in block h-full bg-chart-1" style={{ width: `${detail[key]}%` }} />}
          </span>
        ))}
      </div>
      {labels && (
        <div className="mt-2 flex gap-0.5 text-xs" aria-hidden>
          {PARTS.map(({ key, label }) => (
            <span key={key} style={{ width: `${WEIGHTS[key]}%` }} className="min-w-0">
              <span className="block truncate font-medium">{label}</span>
              <span className="block text-fg-muted">{detail[key] === null ? 'Not known' : detail[key]}</span>
            </span>
          ))}
        </div>
      )}
      {labels && <p className="mt-2 text-xs text-fg-subtle">Need counts for {WEIGHTS.need}%, fit for {WEIGHTS.fit}% and reach for {WEIGHTS.reach}%.</p>}
    </div>
  );
}
