'use client';

import { useEffect, useRef, useState } from 'react';
import type { Overview } from '@/lib/types';

const SERIES = [
  { key: 'added', label: 'Added', fill: 'fill-chart-1', swatch: 'bg-chart-1' },
  { key: 'accepted', label: 'Accepted', fill: 'fill-chart-2', swatch: 'bg-chart-2' },
] as const;
const [H, BASE, LEFT] = [210, 180, 34];
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** A round number at or above the highest bar, that also halves to a whole number. */
export function niceTop(max: number): number {
  if (max <= 4) return 4;
  const size = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 5, 10].map((n) => n * size).find((n) => n >= max && n % 2 === 0) ?? 10 * size;
}
/** A bar standing on the baseline, with only its top corners rounded. */
function bar(x: number, w: number, h: number) {
  const r = Math.min(4, h, w / 2);
  return `M${x} ${BASE}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`;
}

/** Prospects added and accepted in each of the last 12 weeks. */
export default function WeeksChart({ weeks }: { weeks: Overview['weeks'] }) {
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  // Drawn at the real width, so text and bars keep their size on every screen.
  const [W, setW] = useState(640);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  const top = niceTop(Math.max(...weeks.flatMap((w) => [w.added, w.accepted])));
  const step = (W - LEFT) / weeks.length;
  const y = (n: number) => (n / top) * (BASE - 12);
  const shown = at === null ? null : weeks[at];
  return (
    <div ref={box}>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {SERIES.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5 text-fg-muted">
            <span className={`size-2.5 rounded-[3px] ${s.swatch}`} aria-hidden />
            {s.label}
          </span>
        ))}
        <span className="flex-1" />
        <button type="button" onClick={() => setTable(!table)} aria-pressed={table} className="py-1 text-xs font-medium underline">
          {table ? 'Show as chart' : 'Show as table'}
        </button>
      </div>
      {table ? (
        <div className="relative overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-fg-subtle">
              <tr>
                {['Week from', 'Added', 'Accepted'].map((h) => (
                  <th key={h} className="py-1.5 pe-4 text-start font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {weeks.map((w) => (
                <tr key={w.start}>
                  <td className="py-1.5 pe-4">{day(w.start)}</td>
                  <td className="py-1.5 pe-4">{w.added}</td>
                  <td className="py-1.5">{w.accepted}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative" onMouseLeave={() => setAt(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label="Prospects added and accepted in each of the last 12 weeks. Use Show as table to read the numbers.">
            {[0, top / 2, top].map((n) => (
              <g key={n}>
                <line x1={LEFT} x2={W} y1={BASE - y(n)} y2={BASE - y(n)} className={n ? 'stroke-line' : 'stroke-line-strong'} />
                <text x={LEFT - 8} y={BASE - y(n) + 4} textAnchor="end" className="fill-fg-subtle text-[11px]">
                  {n.toLocaleString('en')}
                </text>
              </g>
            ))}
            {weeks.map((w, i) => {
              const x = LEFT + i * step;
              const wide = Math.min(16, step / 2 - 5);
              return (
                <g key={w.start}>
                  {at === i && <rect x={x + 1} y={8} width={step - 2} height={BASE - 8} rx={4} className="fill-muted" />}
                  {SERIES.map((s, j) => w[s.key] > 0 && <path key={s.key} d={bar(x + step / 2 - wide - 1 + j * (wide + 2), wide, Math.max(2, y(w[s.key])))} className={s.fill} />)}
                  {i % (W < 480 ? 5 : 3) === (W < 480 ? 1 : 2) && (
                    <text x={i === weeks.length - 1 ? W : x + step / 2} y={H - 10} textAnchor={i === weeks.length - 1 ? 'end' : 'middle'} className="fill-fg-subtle text-[11px]">
                      {day(w.start)}
                    </text>
                  )}
                  <rect x={x} y={0} width={step} height={BASE} fill="transparent" onMouseEnter={() => setAt(i)} onClick={() => setAt(i)} />
                </g>
              );
            })}
          </svg>
          {shown && at !== null && (
            <div className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg border border-line bg-elevated px-3 py-2 text-xs shadow-card" style={{ left: `${Math.min(86, Math.max(14, ((LEFT + (at + 0.5) * step) / W) * 100))}%` }}>
              <p className="font-medium">Week from {day(shown.start)}</p>
              <p className="text-fg-muted">
                {shown.added} added, {shown.accepted} accepted
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
