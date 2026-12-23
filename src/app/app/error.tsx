'use client';

import { Button } from '@/components/ui';

/** Shown inside the app shell when a page fails to load. The cause is in error_log, never shown here. */
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="text-xl font-bold">This page did not load</h1>
      <p className="mt-2 text-sm text-fg-muted">Try again. If it keeps failing, tell MTK support which page you were on.</p>
      <Button tone="primary" className="mt-6" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
