import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The 30-minute refresh never reshuffles the list under the reader. What it
 * brings waits; only roles the reader has not seen are offered ("2 new
 * roles"), and a refresh with nothing new is taken quietly.
 */
const api = vi.hoisted(() => ({
  getBoardSnapshot: vi.fn(),
  searchWorkdayJobs: vi.fn(),
  searchCareerPagesJobs: vi.fn(),
  searchMncJobs: vi.fn(),
}));
const seed = vi.hoisted(() => ({ titles: ['Backend Engineer'] }));

vi.mock('@/lib/api', () => ({ apiService: api }));
vi.mock('@/hooks/useJobTitles', () => ({
  useJobTitles: () => ({
    titles: seed.titles,
    setTitles: vi.fn(),
    resumeTitles: ['Backend Engineer'],
    ready: true,
    smartSuggestTitles: vi.fn(),
    suggesting: false,
  }),
}));

import { useCombinedJobs } from '@/hooks/useCombinedJobs';

const tab = (...ids: string[]) => ({
  ok: true,
  jobs: ids.map((id) => ({ job_id: id, title: `Backend Engineer ${id}`, company: `Acme ${id}`, apply_link: `https://x/${id}` })),
  total: ids.length, tenants_done: 1, tenants_total: 1, tenants_with_results: 1, cache_hit: true,
  errors: [], window_counts: {}, query_terms: [], industries_available: [], generated_at: '',
});
const board = (workday: string[]) => ({
  data: { available: true, fresh: true, built_at: '2026-11-16T17:50:00Z', age_seconds: 60,
    sources: { workday: tab(...workday), careers: tab('c1'), mncs: tab('m1') } },
});
const ids = (jobs: { job_id: string }[]) => jobs.map((j) => j.job_id).sort();

beforeEach(() => {
  seed.titles = ['Backend Engineer'];
  Object.values(api).forEach((fn) => fn.mockReset());
});

async function opened() {
  api.getBoardSnapshot.mockResolvedValueOnce(board(['w1']));
  const hook = renderHook(() => useCombinedJobs(true));
  await act(async () => { await hook.result.current.run(false, {}, 'initial'); });
  expect(ids(hook.result.current.jobs)).toEqual(['c1', 'm1', 'w1']);
  return hook;
}

describe('a background refresh', () => {
  it('does not mix in the last role when a source fails or a staged board is pending', async () => {
    const { result, rerender } = await opened();
    api.getBoardSnapshot.mockResolvedValueOnce(board(['w8']));
    await act(async () => { await result.current.run(false, {}, 'interval'); });
    seed.titles = ['Digital Designer'];
    rerender();
    api.searchWorkdayJobs.mockResolvedValueOnce({ error: 'down' });
    api.searchCareerPagesJobs.mockResolvedValueOnce({ data: tab('design') });
    api.searchMncJobs.mockResolvedValueOnce({ data: tab() });
    await act(async () => { await result.current.run(true, {}, 'manual'); });
    expect(ids(result.current.jobs)).toEqual(['design']);
    expect(result.current.pendingNewCount).toBe(0);
    expect(result.current.states.workday.error).toBeTruthy();
  });

  it('uses the new titles for a forced preview, never mixing with the previous board', async () => {
    const { result, rerender } = await opened();
    seed.titles = ['Digital Designer'];
    rerender();
    api.getBoardSnapshot.mockResolvedValueOnce({ data: {
      available: true, fresh: false, preview: true, sources: { careers: tab('digital') },
    } });
    api.searchCareerPagesJobs.mockResolvedValueOnce({ error: 'down' });
    api.searchWorkdayJobs.mockResolvedValueOnce({ data: tab('design') });
    api.searchMncJobs.mockResolvedValueOnce({ data: tab() });
    await act(async () => { await result.current.run(true, {}, 'manual'); });
    expect(api.getBoardSnapshot).toHaveBeenLastCalledWith(expect.objectContaining({
      titles: ['Digital Designer'], include_preview: true,
    }));
    expect(api.searchMncJobs.mock.calls[0][0].force_refresh).toBe(true);
    expect(ids(result.current.jobs)).toEqual(['design', 'digital']);
    expect(result.current.pendingNewCount).toBe(0);
  });

  it('previews the latest queued edit once and ignores late answers from the earlier queries', async () => {
    const { result, rerender } = await opened();
    let finishFirst!: (value: { data: ReturnType<typeof tab> }) => void;
    api.searchWorkdayJobs.mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }));
    api.searchCareerPagesJobs.mockResolvedValue({ data: tab() });
    api.searchMncJobs.mockResolvedValue({ data: tab() });
    let first!: ReturnType<typeof result.current.run>;
    await act(async () => { first = result.current.run(true, {}, 'manual'); });
    let finishOldPreview!: (value: ReturnType<typeof board>) => void;
    api.getBoardSnapshot.mockImplementationOnce(() => new Promise(resolve => { finishOldPreview = resolve; }));
    seed.titles = ['Analyst'];
    rerender();
    act(() => result.current.prepareSearch({}));
    expect(result.current.jobs).toEqual([]);
    expect(result.current.lastScanTitles).toEqual(['Analyst']);
    seed.titles = ['Designer'];
    rerender();
    api.getBoardSnapshot.mockResolvedValueOnce({ data: {
      available: true, fresh: false, preview: true, sources: { workday: tab('designer') },
    } });
    await act(async () => {
      result.current.prepareSearch({});
      result.current.prepareSearch({});
    });
    expect(ids(result.current.jobs)).toEqual(['designer']);
    expect(result.current.lastScanTitles).toEqual(['Designer']);
    expect(api.searchWorkdayJobs).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishOldPreview(board(['analyst']));
      api.searchWorkdayJobs.mock.calls[0][1](tab('oldPartial'));
      finishFirst({ data: tab('old') });
      await first;
    });
    expect(ids(result.current.jobs)).toEqual(['designer']);
    api.searchWorkdayJobs.mockResolvedValueOnce({ data: tab('new') });
    await act(async () => { await result.current.run(true, {}, 'manual'); });
    expect(api.getBoardSnapshot).toHaveBeenCalledTimes(3);
    expect(api.searchWorkdayJobs).toHaveBeenCalledTimes(2);
    expect(api.searchWorkdayJobs.mock.calls[1][0].titles).toEqual(['Designer']);
    expect(ids(result.current.jobs)).toEqual(['new']);
  });

  it('settles failed and malformed responses and still shows successful sources', async () => {
    const { result } = renderHook(() => useCombinedJobs(true));
    api.searchWorkdayJobs.mockRejectedValueOnce(new Error('offline'));
    api.searchCareerPagesJobs.mockResolvedValueOnce({ data: {} });
    api.searchMncJobs.mockResolvedValueOnce({ data: tab('ok') });
    await act(async () => { await result.current.run(true, {}, 'manual'); });
    expect(result.current.loading).toBe(false);
    expect(ids(result.current.jobs)).toEqual(['ok']);
    expect(result.current.states.workday.error).toBeTruthy();
    expect(result.current.states.careers.error).toBeTruthy();
  });

  it('does not mark a stale snapshot freshly built when every refresh fails', async () => {
    const stale = board(['w1']);
    stale.data.fresh = false;
    api.getBoardSnapshot.mockResolvedValueOnce(stale);
    api.searchWorkdayJobs.mockResolvedValueOnce({ error: 'down' });
    api.searchCareerPagesJobs.mockResolvedValueOnce({ error: 'down' });
    api.searchMncJobs.mockResolvedValueOnce({ error: 'down' });
    const { result } = renderHook(() => useCombinedJobs(true));
    await act(async () => { expect(await result.current.run(false, {}, 'initial')).toBe('error'); });
    expect(result.current.builtAt).toBe(Date.parse(stale.data.built_at));
    expect(ids(result.current.jobs)).toEqual(['c1', 'm1', 'w1']);
  });

  it('holds new roles until the reader asks for them', async () => {
    const { result } = await opened();
    api.getBoardSnapshot.mockResolvedValueOnce(board(['w1', 'w8', 'w9']));
    await act(async () => { await result.current.run(false, {}, 'interval'); });

    expect(ids(result.current.jobs)).toEqual(['c1', 'm1', 'w1']);
    expect(result.current.pendingNewCount).toBe(2);
    expect(result.current.loading).toBe(false);

    act(() => result.current.applyPending());
    expect(ids(result.current.jobs)).toEqual(['c1', 'm1', 'w1', 'w8', 'w9']);
    expect([...result.current.arrivedIds].sort()).toEqual(['w8', 'w9']);
    expect(result.current.pendingNewCount).toBe(0);
  });

  it('updates existing scores and evidence even while new jobs are waiting', async () => {
    const { result } = await opened();
    const next = board(['w1', 'w8']);
    const updated = { match_score: 83, fit: { score_version: 'fit-v2.14' }, matched_skills: ['node.js'] };
    Object.assign(next.data.sources.workday.jobs[0], updated);
    api.getBoardSnapshot.mockResolvedValueOnce(next);
    await act(async () => { await result.current.run(false, {}, 'interval'); });
    expect(result.current.pendingNewCount).toBe(1);
    expect(ids(result.current.jobs)).toEqual(['c1', 'm1', 'w1']);
    expect(result.current.jobs.find(j => j.job_id === 'w1')).toMatchObject(updated);
  });

  it('takes a refresh with nothing new quietly', async () => {
    const { result } = await opened();
    api.getBoardSnapshot.mockResolvedValueOnce(board(['w1']));
    await act(async () => { await result.current.run(false, {}, 'interval'); });
    expect(result.current.pendingNewCount).toBe(0);
    expect(ids(result.current.jobs)).toEqual(['c1', 'm1', 'w1']);
  });

  it('a failed refresh keeps the list and says so', async () => {
    const { result } = await opened();
    api.getBoardSnapshot.mockResolvedValueOnce({ error: 'down', status: 503 });
    const fail = () => Promise.resolve({ error: 'down' });
    api.searchWorkdayJobs.mockImplementation(fail);
    api.searchCareerPagesJobs.mockImplementation(fail);
    api.searchMncJobs.mockImplementation(fail);
    let outcome: unknown;
    await act(async () => { outcome = await result.current.run(false, {}, 'interval'); });
    expect(outcome).toBe('error');
    expect(ids(result.current.jobs)).toEqual(['c1', 'm1', 'w1']);
    expect(result.current.pendingNewCount).toBe(0);
  });
});

describe('overlapping explicit searches', () => {
  it('starts all sources before the preview and never replaces a finished source', async () => {
    const { result, rerender } = await opened();
    seed.titles = ['Designer'];
    rerender();
    let preview!: (response: ReturnType<typeof board>) => void;
    api.getBoardSnapshot.mockImplementationOnce(() => new Promise(resolve => { preview = resolve; }));
    let finish!: (response: { data: ReturnType<typeof tab> }) => void;
    api.searchWorkdayJobs.mockResolvedValueOnce({ data: tab('final') });
    api.searchCareerPagesJobs.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    api.searchMncJobs.mockResolvedValueOnce({ error: 'down' });
    let scan!: ReturnType<typeof result.current.run>;
    await act(async () => { scan = result.current.run(true, {}, 'manual'); });
    for (const fn of [api.searchWorkdayJobs, api.searchCareerPagesJobs, api.searchMncJobs]) {
      expect(fn).toHaveBeenCalledTimes(1);
    }
    expect(ids(result.current.jobs)).toEqual(['final']);
    await act(async () => { preview(board(['early'])); });
    expect(ids(result.current.jobs)).toEqual(['c1', 'final', 'm1']);
    expect(result.current.states.careers.loading).toBe(true);
    expect(result.current.states.mncs.error).toBeTruthy();
    await act(async () => {
      api.searchCareerPagesJobs.mock.calls[0][1](tab('unscored'));
    });
    expect(ids(result.current.jobs)).toEqual(['c1', 'final', 'm1']);
    await act(async () => {
      finish({ data: tab('done') });
      expect(await scan).toBe('partial');
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.builtAt).toBeNull();
    expect(ids(result.current.jobs)).toEqual(['done', 'final', 'm1']);
  });

  it('finishes without waiting for the preview and ignores it after completion', async () => {
    const { result } = renderHook(() => useCombinedJobs(true));
    let preview!: (response: ReturnType<typeof board>) => void;
    api.getBoardSnapshot.mockImplementationOnce(() => new Promise(resolve => { preview = resolve; }));
    api.searchWorkdayJobs.mockResolvedValueOnce({ data: tab('final') });
    api.searchCareerPagesJobs.mockResolvedValueOnce({ data: tab() });
    api.searchMncJobs.mockResolvedValueOnce({ data: tab() });
    await act(async () => { void result.current.run(true, {}, 'manual'); });
    expect(result.current.loading).toBe(false);
    await act(async () => { preview(board(['early'])); });
    expect(ids(result.current.jobs)).toEqual(['final']);
    expect(result.current.preview).toBe(false);
  });

  it('keeps valid cards and flags failed employers in a fresh stored board without resubmitting', async () => {
    const { result } = renderHook(() => useCombinedJobs(true));
    const fresh = board(['w1']);
    Object.assign(fresh.data.sources.mncs, { diagnostics: { task_errors: 1 } });
    api.getBoardSnapshot.mockResolvedValueOnce(fresh);
    await act(async () => { expect(await result.current.run(false, {}, 'initial')).toBe('partial'); });
    expect(api.searchMncJobs).not.toHaveBeenCalled();
    expect(ids(result.current.jobs)).toEqual(['c1', 'm1', 'w1']);
    expect(result.current.states.mncs.error).toBeTruthy();
    expect(result.current.states.workday.error).toBeNull();
    api.getBoardSnapshot.mockResolvedValueOnce(board(['w1']));
    await act(async () => { expect(await result.current.run(false, {}, 'interval')).toBe('ok'); });
    expect(result.current.states.mncs.error).toBeNull();
  });

  it('retries only incomplete large employers without losing cards or redating the whole board', async () => {
    seed.titles = ['DevOps Engineer', ...Array.from({ length: 39 }, (_, i) => `Platform Engineer ${i}`)];
    const { result } = renderHook(() => useCombinedJobs(true));
    const fresh = board(['w1']);
    Object.assign(fresh.data.sources.mncs, { tenants_total: 8, tenants_done: 8, diagnostics: { task_errors: 1 } });
    api.getBoardSnapshot.mockResolvedValueOnce(fresh);
    await act(async () => { expect(await result.current.run(false, {}, 'initial')).toBe('partial'); });
    const previousBuild = result.current.builtAt;
    api.searchMncJobs.mockImplementationOnce(async (_, partial) => {
      partial({ ...tab('temporary'), streaming: true });
      return { error: 'down' };
    });
    await act(async () => { expect(await result.current.run(true, {}, 'retry')).toBe('partial'); });
    expect(ids(result.current.jobs)).toEqual(['c1', 'm1', 'w1']);
    expect(result.current.states.mncs.error).toBeTruthy();
    api.searchMncJobs.mockResolvedValueOnce({ data: tab('m1', 'm2') });
    await act(async () => { expect(await result.current.run(true, {}, 'retry')).toBe('ok'); });
    expect(api.searchMncJobs).toHaveBeenCalledWith(expect.objectContaining({
      retry_failed: true, force_refresh: true, titles: seed.titles, board: 'for_you',
    }), expect.any(Function));
    expect(api.searchCareerPagesJobs).not.toHaveBeenCalled();
    expect(api.searchWorkdayJobs).not.toHaveBeenCalled();
    expect(api.getBoardSnapshot).toHaveBeenCalledTimes(1);
    expect(result.current.states.mncs.error).toBeNull();
    expect(result.current.builtAt).toBe(previousBuild);
    expect(ids(result.current.jobs)).toEqual(['c1', 'm1', 'm2', 'w1']);
  });

  it('reports an incomplete background refresh and retains older cards for failed sources', async () => {
    const { result } = await opened();
    const previousBuild = result.current.builtAt;
    api.getBoardSnapshot.mockResolvedValueOnce({ error: 'not found' });
    api.searchWorkdayJobs.mockResolvedValueOnce({ data: { ...tab('w2'), tenants_total: 2 } });
    api.searchCareerPagesJobs.mockResolvedValueOnce({ data: { ...tab('stream'), streaming: true } });
    api.searchMncJobs.mockResolvedValueOnce({ data: tab('m2') });
    await act(async () => { expect(await result.current.run(false, {}, 'interval')).toBe('partial'); });
    expect(result.current.states.workday.error).toBeTruthy();
    expect(result.current.states.careers.error).toBeTruthy();
    expect(result.current.pendingNewCount).toBe(2);
    act(() => result.current.applyPending());
    expect(ids(result.current.jobs)).toEqual(['c1', 'm2', 'w2']);
    expect(result.current.builtAt).toBe(previousBuild);
  });
});
