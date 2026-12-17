import { renderHook, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { apiService } from '@/lib/api';
import { useJobDescription } from '@/hooks/useJobDescription';

vi.mock('@/lib/api', () => ({ apiService: { fetchJobDescription: vi.fn() } }));

test('a fetched description carries its level into the cached view without leaking into the next job', async () => {
  const job = { job_id: 'a', title: 'Developer', company: 'Acme', apply_link: 'https://example.org/a', description: '' };
  vi.mocked(apiService.fetchJobDescription).mockResolvedValue({
    status: 200, data: { ok: true, jd_text: 'Requires 5+ years of experience.', seniority: 'senior' },
  });
  const first = renderHook(() => useJobDescription(job, true));
  await waitFor(() => expect(first.result.current.seniority).toBe('senior'));
  first.unmount();
  const cached = renderHook((current) => useJobDescription(current, true), { initialProps: job });
  expect(cached.result.current.seniority).toBe('senior');
  expect(apiService.fetchJobDescription).toHaveBeenCalledTimes(1);
  cached.rerender({ ...job, job_id: 'b', apply_link: '', description: 'Other opening' });
  expect(cached.result.current.seniority).toBeUndefined();
});
