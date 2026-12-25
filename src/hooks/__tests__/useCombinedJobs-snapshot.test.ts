import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Opening the For-you board is a READ. The server rebuilds every active
 * user's board every 30 minutes; the board shows that stored answer and only
 * scans when it is missing or stale, or when the user presses Sync now.
 */
const api = vi.hoisted(() => ({
  getBoardSnapshot: vi.fn(),
  searchWorkdayJobs: vi.fn(),
  searchCareerPagesJobs: vi.fn(),
  searchMncJobs: vi.fn(),
}));

vi.mock('@/lib/api', () => ({ apiService: api }));
vi.mock('@/hooks/useJobTitles', () => ({
  useJobTitles: () => ({
    titles: ['Backend Engineer'],
    setTitles: vi.fn(),
    resumeTitles: ['Backend Engineer'],
    ready: true,
    smartSuggestTitles: vi.fn(),
    suggesting: false,
  }),
}));

import { useCombinedJobs } from '@/hooks/useCombinedJobs';

const tab = (id: string) => ({
  ok: true, jobs: [{ job_id: id, title: `Backend Engineer ${id}`, company: `Acme ${id}`, apply_link: `https://x/${id}` }],
  total: 1, tenants_done: 1, tenants_total: 1, tenants_with_results: 1, cache_hit: true,
  errors: [], window_counts: {}, query_terms: [], industries_available: [], generated_at: '',
});

const scanned = (id: string) => () => Promise.resolve({ data: tab(id) });

function snapshot(fresh: boolean, sources = { workday: tab('w1'), careers: tab('c1'), mncs: tab('m1') }) {
  return { data: { available: true, fresh, built_at: '2026-11-02T17:50:00Z', age_seconds: 600, sources } };
}

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.searchWorkdayJobs.mockImplementation(scanned('w2'));
  api.searchCareerPagesJobs.mockImplementation(scanned('c2'));
  api.searchMncJobs.mockImplementation(scanned('m2'));
});

describe('useCombinedJobs reads the stored board first', () => {
  it('a fresh board is the answer: no scan starts', async () => {
    api.getBoardSnapshot.mockResolvedValue(snapshot(true));
    const { result } = renderHook(() => useCombinedJobs(true));
    await act(async () => { await result.current.run(false, {}, 'initial'); });

    expect(api.searchWorkdayJobs).not.toHaveBeenCalled();
    expect(api.searchMncJobs).not.toHaveBeenCalled();
    expect(result.current.jobs.map((j) => j.job_id).sort()).toEqual(['c1', 'm1', 'w1']);
    expect(result.current.hasResult).toBe(true);
    expect(result.current.builtAt).toBe(Date.parse('2026-11-02T17:50:00Z'));
    expect(api.getBoardSnapshot.mock.calls[0][0]).toMatchObject({
      titles: ['Backend Engineer'], board: 'for_you', us_only: true,
    });
  });

  it('paints the initial matches while scanning and replaces each source independently', async () => {
    api.getBoardSnapshot.mockResolvedValue({ data: {
      available: true, preview: true, fresh: false, built_at: null, age_seconds: null,
      sources: { workday: tab('early'), careers: tab('partial'), mncs: null },
    } });
    let finish!: (response: { data: ReturnType<typeof tab> }) => void;
    api.searchWorkdayJobs.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    let fail!: (response: { error: string }) => void;
    api.searchCareerPagesJobs.mockImplementationOnce(() => new Promise(resolve => { fail = resolve; }));
    const { result } = renderHook(() => useCombinedJobs(true));
    let running!: ReturnType<typeof result.current.run>;
    await act(async () => { running = result.current.run(false, {}, 'initial'); });
    expect(api.getBoardSnapshot).toHaveBeenCalledWith(expect.objectContaining({ include_preview: true }));
    expect(result.current.loading).toBe(true);
    expect(result.current.refreshing).toBe(false);
    expect(result.current.builtAt).toBeNull();
    const ids = () => result.current.jobs.map((j) => j.job_id).sort();
    expect(ids()).toEqual(['early', 'm2', 'partial']);
    await act(async () => { finish({ data: tab('full') }); });
    expect(ids()).toEqual(['full', 'm2', 'partial']);
    await act(async () => {
      api.searchCareerPagesJobs.mock.calls[0][1](tab('unfinished'));
      fail({ error: 'Network down' });
      await running;
    });
    expect(ids()).toEqual(['full', 'm2', 'partial']);
    expect(result.current.states.careers.error).toBeTruthy();
    expect(result.current.pendingNewCount).toBe(0);
    expect(result.current.loading).toBe(false);
    for (const fn of [api.searchWorkdayJobs, api.searchCareerPagesJobs, api.searchMncJobs]) {
      expect(fn).toHaveBeenCalledTimes(1);
      expect(fn.mock.calls[0][0]).not.toHaveProperty('include_preview');
    }
  });

  it('discards a previous account’s delayed preview without scanning under the new account', async () => {
    const token = (sub: string) => 'header.' + btoa(JSON.stringify({ sub })) + '.signature';
    localStorage.setItem('auth_token', token('first@example.test'));
    try {
      let finish!: (response: unknown) => void;
      api.getBoardSnapshot.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      const { result } = renderHook(() => useCombinedJobs(true));
      let running!: ReturnType<typeof result.current.run>;
      await act(async () => { running = result.current.run(false, {}, 'initial'); });
      localStorage.setItem('auth_token', token('next@example.test'));
      await act(async () => {
        finish({ data: { ...snapshot(false).data, preview: true } });
        await running;
      });
      expect(result.current.jobs).toEqual([]);
      expect(result.current.loading).toBe(false);
      expect(api.searchWorkdayJobs).not.toHaveBeenCalled();
    } finally {
      localStorage.removeItem('auth_token');
    }
  });

  it('a stale board stays on screen and is updated behind it (owner, 2026-11-16: a reload must not scan again)', async () => {
    api.getBoardSnapshot.mockResolvedValue(snapshot(false, { workday: tab('w1') } as never));
    const { result } = renderHook(() => useCombinedJobs(true));
    await act(async () => { await result.current.run(false, {}, 'initial'); });

    expect(api.searchWorkdayJobs).toHaveBeenCalledTimes(1);
    expect(api.searchWorkdayJobs.mock.calls[0][0]).toMatchObject({ board: 'for_you', force_refresh: false });
    // The stored board is what the reader sees; the update never replaced it
    // or showed the scanning state.
    expect(result.current.jobs.map((j) => j.job_id)).toEqual(['w1']);
    expect(result.current.loading).toBe(false);
    expect(result.current.pendingNewCount).toBe(3);
    act(() => result.current.applyPending());
    expect(result.current.jobs.map((j) => j.job_id).sort()).toEqual(['c2', 'm2', 'w2']);
  });

  it('the 30-minute look never bypasses the server cache', async () => {
    api.getBoardSnapshot.mockResolvedValue(snapshot(false, { workday: tab('w1') } as never));
    const { result } = renderHook(() => useCombinedJobs(true));
    await act(async () => { await result.current.run(true, {}, 'interval'); });
    expect(api.searchCareerPagesJobs.mock.calls[0][0]).toMatchObject({ force_refresh: false });
  });

  it('nothing stored (or an older backend) just scans', async () => {
    api.getBoardSnapshot.mockResolvedValue({ error: 'Not found', status: 404 });
    const { result } = renderHook(() => useCombinedJobs(true));
    await act(async () => { await result.current.run(false, {}, 'initial'); });
    expect(api.searchCareerPagesJobs).toHaveBeenCalledTimes(1);
    expect(result.current.jobs).toHaveLength(3);
  });

  it('Sync now on an existing board skips the snapshot and always scans', async () => {
    api.getBoardSnapshot.mockResolvedValue(snapshot(true));
    const { result } = renderHook(() => useCombinedJobs(true));
    await act(async () => { await result.current.run(false, {}, 'initial'); });
    api.getBoardSnapshot.mockClear();
    await act(async () => { await result.current.run(true, {}, 'manual'); });
    expect(api.getBoardSnapshot).not.toHaveBeenCalled();
    expect(api.searchMncJobs.mock.calls[0][0]).toMatchObject({ force_refresh: true });
  });
});

describe('useCombinedJobs carries the end of the previous visit', () => {
  it('reads seen_through from the stored board', async () => {
    api.getBoardSnapshot.mockResolvedValue({
      data: { ...snapshot(true).data, seen_through: '2026-11-03T12:00:00Z' },
    });
    const { result } = renderHook(() => useCombinedJobs(true));
    await act(async () => { await result.current.run(false, {}, 'initial'); });
    expect(result.current.seenThrough).toBe('2026-11-03T12:00:00Z');
  });

  it('absent or null means unknown', async () => {
    api.getBoardSnapshot.mockResolvedValue({ data: { ...snapshot(true).data, seen_through: null } });
    const { result } = renderHook(() => useCombinedJobs(true));
    await act(async () => { await result.current.run(false, {}, 'initial'); });
    expect(result.current.seenThrough).toBeNull();
    api.getBoardSnapshot.mockResolvedValue(snapshot(true));
    await act(async () => { await result.current.run(false, {}, 'interval'); });
    expect(result.current.seenThrough).toBeNull();
  });

  it('keeps the first value for the session, so New does not shrink at a refresh', async () => {
    api.getBoardSnapshot.mockResolvedValue({
      data: { ...snapshot(true).data, seen_through: '2026-11-03T12:00:00Z' },
    });
    const { result } = renderHook(() => useCombinedJobs(true));
    await act(async () => { await result.current.run(false, {}, 'initial'); });
    api.getBoardSnapshot.mockResolvedValue({
      data: { ...snapshot(true).data, seen_through: '2026-11-04T09:00:00Z' },
    });
    await act(async () => { await result.current.run(false, {}, 'interval'); });
    expect(result.current.seenThrough).toBe('2026-11-03T12:00:00Z');
  });
});
