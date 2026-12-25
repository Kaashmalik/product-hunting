'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Act } from '@/components/prospects/Decision';
import { api } from '@/components/ui';
import type { ProspectDetails } from '@/lib/types';

/** One prospect's details, kept fresh while something is running. `act` does one thing and shows the new state. */
export function useDetails(id: string | null) {
  const [d, setD] = useState<ProspectDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(id);

  const load = useCallback(async () => {
    if (!id) return;
    current.current = id;
    try {
      const next = await api<ProspectDetails>(`/api/app/prospects/details?id=${id}`);
      // Moving quickly through the queue: an answer about an earlier prospect is dropped.
      if (current.current === id) setD(next);
    } catch (e) {
      if (current.current === id) setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  const shown = d && d.prospect.id === id ? d : null;
  const moving = Boolean(shown && (shown.checking || shown.deliveries.some((x) => x.status === 'pending')));
  useEffect(() => {
    if (!moving) return;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [moving, d, load]);

  const act: Act = async (path, method, json) => {
    setError(null);
    try {
      await api(path, { method, json });
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  return { d: shown, error, load, act };
}
