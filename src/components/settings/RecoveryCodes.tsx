'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';

/** Shown once, right after they are made. */
export default function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      <p role="status" className="text-sm text-fg-muted">
        <strong className="font-semibold text-fg">Save these recovery codes now. They are not shown again.</strong> If you lose your phone, one of them stands in for the code from your app. Each works once. Keep them in a password manager or on paper.
      </p>
      <ul className="grid gap-x-6 gap-y-1 rounded-xl bg-muted p-3 font-mono text-sm sm:grid-cols-2">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => navigator.clipboard?.writeText(codes.join('\n')).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy all'}</Button>
        <Button tone="primary" onClick={onDone}>
          I saved them
        </Button>
      </div>
    </div>
  );
}
