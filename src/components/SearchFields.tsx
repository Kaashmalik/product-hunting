import { Field, Input, Select } from '@/components/ui';
import { MARKETS, TRADE_IDS, tradeById } from '@/lib/markets';
import type { Country } from '@/lib/places';

/** Trade, city, a word in the name and a limit: the same choices for a one-time and a repeating search. */
export function SearchFields({ country }: { country: Country }) {
  const market = MARKETS[country];
  return (
    <>
      <Field label="Trade">
        <Select name="trade" key={`t${country}`}>
          {[...new Set([...market.trades, ...TRADE_IDS])].map((id) => (
            <option key={id} value={id}>
              {tradeById(id)?.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="City">
        <Select name="city" key={`c${country}`}>
          {market.cities.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Word in the name (optional)">
        <Input name="keyword" minLength={2} maxLength={40} placeholder="family" />
      </Field>
      <Field label="At most">
        <Select name="limit" defaultValue="200">
          {[25, 50, 100, 200].map((n) => (
            <option key={n} value={n}>
              {n} businesses
            </option>
          ))}
        </Select>
      </Field>
    </>
  );
}

export const OsmCredit = () => (
  <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">
    © OpenStreetMap contributors
  </a>
);
