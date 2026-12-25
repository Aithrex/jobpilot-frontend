import { useCallback, useEffect, useRef, useState } from 'react';
import { apiService } from '@/lib/api';
import type { PipelineFunnel } from '@/types/pipeline';

// Keep the last good value during refresh. A newer load (e.g. after an upload)
// wins even if the earlier request returns last.
export function useDashboardPanel<T>(read: () => Promise<T | null>, enabled = true) {
  const [state, setState] = useState<{ value: T | null; pending: boolean; failed: boolean }>({
    value: null,
    pending: true,
    failed: false,
  });
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++generation.current;
    setState((previous) => ({ ...previous, pending: true }));
    const value = await read().catch(() => null);
    if (generation.current !== id) return;
    setState((previous) => ({
      value: value ?? previous.value,
      pending: false,
      failed: value === null,
    }));
    return value !== null;
  }, [read]);
  useEffect(() => {
    if (enabled) void refresh();
    return () => {
      generation.current++;
    };
  }, [enabled, refresh]);
  const update = useCallback((apply: (current: T) => T) => {
    setState((previous) =>
      previous.value === null
        ? previous
        : {
            ...previous,
            value: apply(previous.value),
          },
    );
  }, []);
  return { ...state, refresh, update, initial: state.pending && state.value === null };
}

export async function readFunnel(): Promise<PipelineFunnel | null> {
  const { data } = await apiService.getPipelineFunnel();
  return Array.isArray(data?.stages) && data.conversion ? data : null;
}
