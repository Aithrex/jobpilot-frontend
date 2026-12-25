import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { readFunnel, useDashboardPanel } from '../useDashboardPanel';


const getPipelineFunnel = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ apiService: { getPipelineFunnel } }));

it('ignores older responses and keeps the last good result on a failed refresh', async () => {
  let finish!: (value: string) => void;
  const read = vi
    .fn<() => Promise<string | null>>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce('latest')
    .mockRejectedValueOnce(new Error('offline'));
  const { result } = renderHook(() => useDashboardPanel(read));
  await act(async () => {
    await result.current.refresh();
  });
  expect(result.current.value).toBe('latest');
  await act(async () => {
    finish('stale');
  });
  expect(result.current.value).toBe('latest');
  await act(async () => {
    await result.current.refresh();
  });
  expect(result.current).toMatchObject({ value: 'latest', failed: true, pending: false });
});

it('rejects incomplete funnel data before rendering conversion rates', async () => {
  getPipelineFunnel.mockResolvedValue({ data: { stages: [] } });
  const { result } = renderHook(() => useDashboardPanel(readFunnel));
  await waitFor(() => expect(result.current.failed).toBe(true));
  expect(result.current.value).toBeNull();
});
