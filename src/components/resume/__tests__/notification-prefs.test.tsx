import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import NotificationsTab from '../NotificationsTab';

const api = vi.hoisted(() => ({
  getNotificationPrefs: vi.fn(),
  updateNotificationPrefs: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ apiService: api }));
const error = vi.hoisted(() => vi.fn());
vi.mock('@/lib/notify', () => ({ notifyError: error }));
const prefs = {
  unsubscribed: false,
  events: { daily_digest: true, match_alert: false, interview_reminder: true },
  quiet_hours: { enabled: true, start: '22:00', end: '7:00', tz: 'Europe/London' },
};
const mount = () => render(<MemoryRouter><NotificationsTab /></MemoryRouter>);

beforeEach(() => {
  vi.resetAllMocks();
  api.getNotificationPrefs.mockResolvedValue({ data: prefs });
});

it('sends one changed event without resubscribing anyone to unrelated lists', async () => {
  api.updateNotificationPrefs.mockResolvedValue({ data: { ...prefs, events: { ...prefs.events, match_alert: true } } });
  mount();
  const toggle = await screen.findByLabelText('Strong job matches');
  fireEvent.click(toggle);
  expect(api.updateNotificationPrefs).toHaveBeenCalledWith({ events: { match_alert: true } });
  expect(await screen.findByText('Changes saved')).toBeVisible();
  expect(toggle).toBeChecked();
});

it('serializes changes and keeps application updates independent of the master opt out', async () => {
  let resolve!: (value: unknown) => void;
  api.updateNotificationPrefs.mockReturnValue(new Promise(done => { resolve = done; }));
  mount();
  const toggle = await screen.findByLabelText('Allow scheduled alerts');
  fireEvent.click(toggle);
  fireEvent.click(toggle);
  expect(api.updateNotificationPrefs).toHaveBeenCalledTimes(1);
  expect(api.updateNotificationPrefs).toHaveBeenCalledWith({ unsubscribed: true });
  expect(screen.getByLabelText('Morning job digest')).toBeDisabled();
  expect(screen.getByLabelText('Interview reminders')).toBeDisabled();
  resolve({ data: { ...prefs, unsubscribed: true } });
  await screen.findByText('Changes saved');
  expect(toggle).not.toBeChecked();
  expect(screen.getByLabelText('Morning job digest')).toBeDisabled();
  expect(screen.getByLabelText('Interview reminders')).toBeEnabled();
});

it('retries malformed data and retains unsaved hours including timezone on a write error', async () => {
  api.getNotificationPrefs.mockResolvedValueOnce({ data: { master_enabled: true } });
  api.updateNotificationPrefs.mockResolvedValueOnce({ error: 'Offline' });
  mount();
  fireEvent.click(await screen.findByText('Retry'));
  const to = await screen.findByLabelText('To');
  expect(to).toHaveValue('07:00');
  fireEvent.change(to, { target: { value: '08:30' } });
  fireEvent.blur(to);
  expect(api.updateNotificationPrefs).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Save hours'));
  await waitFor(() => expect(error).toHaveBeenCalled());
  expect(api.updateNotificationPrefs).toHaveBeenCalledWith({ quiet_hours: { ...prefs.quiet_hours, end: '08:30' } });
  expect(to).toHaveValue('08:30');
  expect(screen.getByText('Save hours')).toBeEnabled();
});
