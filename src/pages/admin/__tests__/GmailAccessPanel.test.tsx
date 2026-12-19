import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { GmailAccessPanel } from '../GmailAccessPanel';
import { apiService } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  apiService: {
    getAdminGmailAccess: vi.fn(),
    previewAdminGmailTesters: vi.fn(),
    approveAdminGmailAccess: vi.fn(),
  },
}));

const api = vi.mocked(apiService);
const overview = {
  gate: 'try', consent_mode: 'testing', limit: 100, used: 1, pending: [], approved: [],
  connected_without_a_record: ['connected@example.test'],
} as const;

beforeEach(() => {
  vi.clearAllMocks();
  api.getAdminGmailAccess.mockResolvedValue({ data: { ...overview, pending: [], approved: [], connected_without_a_record: [] } });
});

test('preview requires console input and explicit copy, clears stale results and never approves', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  try {
    api.previewAdminGmailTesters.mockResolvedValue({
      data: { addresses: ['next@example.test'], eligible: 2, deferred: 1, custom_domains_held: 2,
        alternate_requests_held: 1, known_or_consumed: 99, limit: 100 },
    });
    render(<GmailAccessPanel />);
    const preview = await screen.findByRole('button', { name: 'Preview additions' });
    expect(preview).toBeDisabled();
    const used = screen.getByLabelText('Quota used in Google Cloud');
    fireEvent.change(used, { target: { value: '99' } });
    expect(preview).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Current Google testers'), { target: { value: 'existing@example.test' } });
    fireEvent.click(preview);
    await screen.findByText('next@example.test');
    expect(api.previewAdminGmailTesters).toHaveBeenCalledWith({ existing: 'existing@example.test', used: 99 });
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Copy 1 address' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('next@example.test'));
    expect(api.approveAdminGmailAccess).not.toHaveBeenCalled();
    fireEvent.change(used, { target: { value: '100' } });
    expect(screen.queryByText('next@example.test')).not.toBeInTheDocument();
  } finally {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

test('production displays aggregate health without exposing a legacy queue', async () => {
  api.getAdminGmailAccess.mockResolvedValue({
    data: { ...overview, consent_mode: 'production', gate: 'open', approved: [],
      connected_without_a_record: ['private@example.test'], pending: [],
      connections: { total: 3, needs_reconnect: 1, never_finished_a_scan: 0, scan_unfinished: 0 } },
  });
  render(<GmailAccessPanel />);
  expect(await screen.findByText('Connected mailboxes')).toBeInTheDocument();
  expect(screen.queryByText(/private@example.test|Waiting|Compare registered users|address you already added/)).toBeNull();
});

test('a full tester list does not offer a copy action', async () => {
  api.previewAdminGmailTesters.mockResolvedValue({
    data: { addresses: [], eligible: 2, deferred: 2, custom_domains_held: 0,
      alternate_requests_held: 0, known_or_consumed: 100, limit: 100 },
  });
  render(<GmailAccessPanel />);
  fireEvent.change(await screen.findByLabelText('Current Google testers'), { target: { value: 'existing@example.test' } });
  fireEvent.change(screen.getByLabelText('Quota used in Google Cloud'), { target: { value: '100' } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview additions' }));
  expect(await screen.findByText(/No places left/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Copy/ })).not.toBeInTheDocument();
});

test('marking an individual approval checks the exact address shown to the owner', async () => {
  const target = { user_email: 'signup@example.test', google_email: 'selected@example.test' };
  api.getAdminGmailAccess.mockResolvedValue({
    data: { ...overview, approved: [], connected_without_a_record: [],
      pending: [{ ...target, state: 'requested', requested_at: null, decided_at: null }] },
  });
  api.approveAdminGmailAccess.mockResolvedValue({ data: {
    ...overview, approved: [], connected_without_a_record: [], pending: [], notified: true,
  } });
  render(<GmailAccessPanel />);
  fireEvent.click(await screen.findByRole('button', { name: 'Mark as added' }));
  await waitFor(() => expect(screen.getByText('Nobody is waiting.')).toBeInTheDocument());
  expect(api.approveAdminGmailAccess).toHaveBeenCalledWith(target);
});
