'use client';

import { Button } from '@/components/ui';

export default function PrintButton({ approved }: { approved: boolean }) {
  return (
    <Button tone={approved ? 'primary' : 'secondary'} onClick={() => window.print()}>
      {approved ? 'Print or save as PDF' : 'Print the draft'}
    </Button>
  );
}
