'use client';

import { useState } from 'react';
import type { Act } from '@/components/prospects/Decision';
import { Button, Field, Input, Select } from '@/components/ui';
import { SEARCH_PLACES } from '@/lib/audit';

/** For a business without a website in our records: what a person found when they searched for one. */
export default function SearchForm({ id, act, again }: { id: string; act: Act; again: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <details className="mt-3 rounded-lg border border-line px-3">
      <summary className="cursor-pointer py-2 text-sm font-medium">{again ? 'I searched again' : 'I searched for their website'}</summary>
      <form
        className="space-y-4 pb-3 pt-1"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          setBusy(true);
          await act('/api/app/prospects/search', 'POST', { prospectId: id, places: form.getAll('places'), result: form.get('result'), note: form.get('note') });
          setBusy(false);
        }}
      >
        <p className="text-sm text-fg-muted">Found it? Add it under Business instead. If you did not, a web search and one more place are needed before it counts as an opportunity.</p>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Where you looked</legend>
          <div className="space-y-2">
            {Object.entries(SEARCH_PLACES).map(([value, label]) => (
              <label key={value} className="flex min-h-6 items-center gap-2 text-sm">
                <input type="checkbox" name="places" value={value} className="size-4 accent-[var(--brand)]" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="What you found">
          <Select name="result">
            <option value="none">No website of their own</option>
            <option value="unsure">I am not sure</option>
          </Select>
        </Field>
        <Field label="Note (optional)" hint="What you searched for, or what made you unsure. Do not copy details from Google Maps.">
          <Input name="note" maxLength={500} />
        </Field>
        <Button type="submit" size="sm" tone="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save search'}
        </Button>
      </form>
    </details>
  );
}
