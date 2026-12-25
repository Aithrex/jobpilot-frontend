import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { FeedbackPanel } from '../FeedbackPanel';
import { QuotasPanel } from '../QuotasPanel';

const api = vi.hoisted(() => ({
  getAdminFeedback: vi.fn(),
  getAdminUsers: vi.fn(),
  updateAdminUserQuota: vi.fn(),
  updateAdminFeedback: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ apiService: api }));
const email = 'sample@example.test';
const open = { id: 'f', type: 'quota_bump', email, status: 'open', message: 'More requests' };

beforeEach(() => {
  vi.resetAllMocks();
  api.getAdminUsers.mockResolvedValue({ data: {
    users: [{ id: 'u', name: 'Example', email, daily_tailor_limit_custom: null, daily_tailor_limit_effective: 4 }],
    has_more: true, default_daily_limit: 4,
  } });
  api.getAdminFeedback.mockResolvedValue({ data: { feedback: [open] } });
});

it('ignores stale filter results and preserves a failed refresh without showing false emptiness', async () => {
  let release!: (value: unknown) => void;
  api.getAdminFeedback.mockReturnValueOnce(new Promise(done => { release = done; }))
    .mockResolvedValueOnce({ data: { feedback: [{ ...open, status: 'resolved', message: 'Already handled' }] } })
    .mockResolvedValueOnce({ error: 'Offline' });
  render(<FeedbackPanel />);
  fireEvent.click(screen.getByText('Resolved'));
  expect(await screen.findByText('Already handled')).toBeVisible();
  await act(async () => release({ data: { feedback: [open] } }));
  expect(screen.queryByText('More requests')).toBeNull();
  fireEvent.click(screen.getByText('Refresh feedback'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Showing the previous results');
  expect(screen.getByText('Already handled')).toBeVisible();
  expect(screen.queryByText('No feedback in this view.')).toBeNull();
});

it('validates whole quotas and never resolves a request when reducing a limit', async () => {
  api.updateAdminUserQuota.mockResolvedValue({ data: { daily_tailor_limit_custom: 2, daily_tailor_limit_effective: 2 } });
  render(<QuotasPanel />);
  const input = await screen.findByLabelText('Daily quota for ' + email);
  expect(screen.getByText(/newest 1,000/)).toBeVisible();
  for (const invalid of ['2.5', '32foo', '-12']) {
    fireEvent.change(input, { target: { value: invalid } });
    fireEvent.click(screen.getByText('Save'));
  }
  expect(api.updateAdminUserQuota).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '2' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(screen.getByText('Custom · 2')).toBeVisible());
  expect(api.updateAdminUserQuota).toHaveBeenCalledWith(email, 2);
  expect(api.updateAdminFeedback).not.toHaveBeenCalled();
  expect(screen.getByText('Requested more')).toBeVisible();
});

it('never invents a quota when the directory fails and permits an in-place retry', async () => {
  api.getAdminUsers.mockResolvedValueOnce({ error: 'Offline' });
  render(<QuotasPanel />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not refresh quotas');
  expect(screen.queryByText(/Default limit is/)).toBeNull();
  fireEvent.click(screen.getByText('Refresh quotas'));
  expect(await screen.findByLabelText('Daily quota for ' + email)).toBeEnabled();
});
