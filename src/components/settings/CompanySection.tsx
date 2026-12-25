'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, Button, Card, ErrorText, Field, Input, Select, Textarea, Toast } from '@/components/ui';
import { COUNTRIES, COUNTRY_CODES } from '@/lib/places';
import type { Tenant } from '@/lib/types';

export default function CompanySection({ tenant, isOwner, hasTwoStep }: { tenant: Tenant; isOwner: boolean; hasTwoStep: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(form: HTMLFormElement) {
    setBusy(true);
    setError(null);
    const values: Record<string, unknown> = Object.fromEntries(new FormData(form));
    for (const key of ['ai_daily_cents', 'ai_monthly_cents']) if (key in values) values[key] = Math.round(Number(values[key]) * 100);
    if (isOwner && (hasTwoStep || tenant.require_two_step)) values.require_two_step = values.require_two_step === 'on';
    try {
      await api('/api/app/settings', { method: 'PATCH', json: values });
      setToast('Settings saved.');
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Company">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save(e.currentTarget);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Company name">
            <Input name="name" defaultValue={tenant.name} required maxLength={80} />
          </Field>
          <Field label="Country" hint="Sets your time zone and the default for reading local phone numbers.">
            <Select name="country" defaultValue={tenant.country}>
              {COUNTRY_CODES.map((c) => (
                <option key={c} value={c}>
                  {COUNTRIES[c].name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <fieldset className="space-y-4 border-t border-line pt-4">
          <legend className="sr-only">Who drafts come from</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Sender name" hint="Drafts are signed with this name. Leave empty to use the name of whoever writes the draft.">
              <Input name="sender_name" defaultValue={tenant.sender_name ?? ''} maxLength={80} />
            </Field>
            <Field label="Postal address" hint="Added under drafts to the US and Canada, where the law asks for it.">
              <Input name="sender_address" defaultValue={tenant.sender_address ?? ''} maxLength={300} />
            </Field>
          </div>
          <Field label="About your company" hint="A few plain facts the AI may use. Only write what is true.">
            <Textarea name="sender_about" defaultValue={tenant.sender_about ?? ''} maxLength={600} rows={3} />
          </Field>
        </fieldset>
        {isOwner && (
          <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
            <Field label="AI limit per day (US$)" hint="Drafts stop when this is reached.">
              <Input name="ai_daily_cents" type="number" min={0} max={1000} step="0.01" required defaultValue={tenant.ai_daily_cents / 100} />
            </Field>
            <Field label="AI limit per month (US$)">
              <Input name="ai_monthly_cents" type="number" min={0} max={10000} step="0.01" required defaultValue={tenant.ai_monthly_cents / 100} />
            </Field>
          </div>
        )}
        {isOwner && (
          <label className="flex items-start gap-3 border-t border-line pt-4 text-sm">
            <input type="checkbox" name="require_two_step" defaultChecked={tenant.require_two_step} disabled={!hasTwoStep && !tenant.require_two_step} className="mt-0.5 size-4 accent-[var(--brand)]" />
            <span>
              <span className="block font-medium">Everyone must use two-step sign-in</span>
              <span className="text-fg-muted">{hasTwoStep || tenant.require_two_step ? 'People without it are asked to set it up before they can continue.' : 'Turn it on for yourself first, under My account.'}</span>
            </span>
          </label>
        )}
        <ErrorText message={error} />
        <Button tone="primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save settings'}
        </Button>
      </form>
      <Toast message={toast} onDone={() => setToast(null)} />
    </Card>
  );
}
