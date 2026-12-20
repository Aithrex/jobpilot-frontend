import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { useTrackerData } from '../useTrackerData';

const api = vi.hoisted(() => ({ listTailoringRecords: vi.fn(), updateApplication: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiService: api }));
const page = (status: string) => ({ data: { records: [{ record_id: 'a', application: { status } }] } });

beforeEach(() => vi.resetAllMocks());

test('a late initial page cannot undo a Gmail refresh or leave the skeleton up', async () => {
  let finish!: (data: ReturnType<typeof page>) => void;
  api.listTailoringRecords.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(page('rejected'));
  const { result } = renderHook(() => useTrackerData());
  await act(async () => result.current.refetchSilent());
  await act(async () => finish(page('applied')));
  expect(result.current.records[0].application?.status).toBe('rejected');
  expect(result.current.loading).toBe(false);
});

test('a stage saved while a refresh is reading pages survives its older response', async () => {
  let finish!: (data: ReturnType<typeof page>) => void;
  api.listTailoringRecords.mockResolvedValueOnce(page('applied'))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  api.updateApplication.mockResolvedValue({ data: { application: { status: 'interviewing' } } });
  const { result } = renderHook(() => useTrackerData());
  await waitFor(() => expect(result.current.loading).toBe(false));
  const refreshing = result.current.refetchSilent();
  await act(async () => result.current.setStatus('a', 'interviewing'));
  await act(async () => { finish(page('applied')); await refreshing; });
  expect(result.current.records[0].application?.status).toBe('interviewing');
});
