import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiService } from '@/lib/api';

describe('For-you polling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function pollTimes(until: number) {
    const calls: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/search')) return Response.json({ job_id: 'scan' }, { status: 202 });
      expect(url).toMatch(/resume\/job\/scan$/);
      calls.push(Date.now());
      return Response.json(Date.now() >= until
        ? { status: 'completed', result: { jobs: [] } }
        : { status: 'processing' });
    }));
    return calls;
  }

  it.each(['searchWorkdayJobs', 'searchCareerPagesJobs', 'searchMncJobs'] as const)(
    '%s checks early and then backs off to two seconds', async method => {
      const calls = pollTimes(5000);
      const scan = apiService[method]({ board: 'for_you' });
      await vi.advanceTimersByTimeAsync(7500);
      expect(calls).toEqual([0, 500, 1250, 2250, 3250, 4250, 6250]);
      expect((await scan).data?.jobs).toEqual([]);
    },
  );

  it('retains the original cadence outside the combined board', async () => {
    const calls = pollTimes(3000);
    const scan = apiService.searchWorkdayJobs({});
    await vi.advanceTimersByTimeAsync(4500);
    expect(calls).toEqual([0, 2000, 4000]);
    expect((await scan).data?.jobs).toEqual([]);
  });
});
