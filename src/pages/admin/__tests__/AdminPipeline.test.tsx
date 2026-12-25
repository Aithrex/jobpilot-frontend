import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import AdminPortal from '../../AdminPortal';

const api = vi.hoisted(() => ({
  getAdminStats: vi.fn(),
  getAdminUsers: vi.fn(),
  getAdminUserDetail: vi.fn(),
  getAdminUserOverride: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ apiService: api }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, isAdmin: true, user: { email: 'admin@example.com' } }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

const pipeline = {
  total: 7, in_progress: 3, by_status: { applied: 2, interviewing: 1, rejected: 4 },
  reached_interview: 2, reached_offer: 0, last_updated_at: '2026-09-12T00:00:00Z',
};
const first = { email: 'one@example.com', id: '1', pipeline, tailoring_sessions: 4 };
const second = {
  email: 'two@example.com', id: '2',
  pipeline: { ...pipeline, total: 1, in_progress: 1, by_status: { applied: 1 } },
};
const stats = {
  total_users: 2, users_7d: 1, users_30d: 2, tailoring_7d: 1, tailoring_30d: 3,
  total_applications: 8, pipeline: { ...pipeline, total: 8, in_progress: 4, by_status: { ...pipeline.by_status, applied: 3 } },
};

beforeEach(() => {
  vi.resetAllMocks();
  api.getAdminStats.mockResolvedValue({ data: stats });
  api.getAdminUsers.mockResolvedValue({ data: { users: [first, second], has_more: false } });
  api.getAdminUserDetail.mockResolvedValue({ data: {
    user: { ...first, tailoring_sessions: 105 }, pipeline,
    tailoring_records: [{ record_id: 'first', jd_analysis: { job_title: 'Engineer' }, application: { status: 'rejected' } }],
  } });
  api.getAdminUserOverride.mockResolvedValue({ data: {} });
});

it('distinguishes current stages from historical milestones and narrows the user list', async () => {
  render(<AdminPortal />);
  const overview = await screen.findByRole('region', { name: 'Application pipeline' });
  expect(overview).toHaveTextContent(/In progress\s*4/);
  expect(overview).toHaveTextContent(/Rejected\s*4/);
  expect(overview).toHaveTextContent(/Reached interview\s*2/);
  expect(screen.queryByText('No tailoring activity in the last 14 days.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'View applications by user' }));
  const filter = await screen.findByRole('combobox', { name: 'Application stage' });
  const person = screen.getByRole('button', { name: /one@example.com/ });
  expect(person).toHaveTextContent(/In progress\s*3/);
  expect(person).toHaveTextContent(/Rejected\s*4/);
  expect(screen.getByText('two@example.com')).toBeInTheDocument();
  fireEvent.change(filter, { target: { value: 'rejected' } });
  expect(screen.queryByText('two@example.com')).not.toBeInTheDocument();
  fireEvent.click(person);
  const detail = await screen.findByRole('region', { name: 'Application pipeline' });
  expect(detail).toHaveTextContent(/In progress\s*3/);
  expect(detail).toHaveTextContent(/Reached interview\s*2/);
  expect(within(detail).getByText('Interviewing')).toBeInTheDocument();
  expect(api.getAdminUserDetail).toHaveBeenCalledWith(first.email);
  expect(screen.getAllByText('105').length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: /Recent records/ }));
  expect(await screen.findByText('Engineer')).toBeInTheDocument();
  expect(screen.getByText('Rejected')).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: /^Overview$/ })[0]);
  await screen.findByText('Snapshot');
});

it('shows unknown separately from zero when tracker aggregation fails', async () => {
  api.getAdminStats.mockResolvedValue({ data: { ...stats, pipeline: null, total_applications: null } });
  render(<AdminPortal />);
  expect(await screen.findByText('Application counts are unavailable.')).toBeInTheDocument();
  expect(screen.queryByText('Pipeline empty')).not.toBeInTheDocument();
});

it('allows server search beyond the first page without replacing the overview', async () => {
  api.getAdminUsers.mockResolvedValueOnce({ data: { users: [first], has_more: true } })
    .mockResolvedValue({ data: { users: [second], has_more: false } });
  render(<AdminPortal />);
  fireEvent.click(await screen.findByRole('button', { name: 'View applications by user' }));
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'two@example' } });
  await waitFor(() => expect(api.getAdminUsers).toHaveBeenCalledWith('two@example'));
  expect(await screen.findByText('two@example.com')).toBeInTheDocument();
});

it('shows sign-ins independent of registrations and loads tracker accounts on demand', async () => {
  api.getAdminStats.mockResolvedValue({ data: {
    ...stats,
    sign_ins: {
      measured_at: new Date().toISOString(),
      accounts: { '24h': 17, '7d': 42, '30d': 65 },
      latest: [{ email: first.email, name: 'Alex', last_login: new Date().toISOString() }],
    },
  } });
  render(<AdminPortal />);
  const panel = within(await screen.findByRole('region', { name: 'Account activity' }));
  await waitFor(() => expect(panel.getByText('17')).toBeVisible());
  expect(panel.getByText('42')).toBeVisible();
  expect(panel.getByText('65')).toBeVisible();
  expect(panel.getByRole('button', { name: /Alex/ })).toHaveTextContent('Signed in');
  expect(panel.queryByText(/Online/)).toBeNull();
  expect(api.getAdminUsers).not.toHaveBeenCalled();
  fireEvent.click(panel.getByRole('button', { name: 'Tracker' }));
  expect(await panel.findByText(/Latest update per account/)).toBeVisible();
  expect(api.getAdminUsers).toHaveBeenCalledTimes(1);
  fireEvent.click(panel.getByRole('button', { name: 'Sign-ins' }));
  fireEvent.click(panel.getByRole('button', { name: /Alex/ }));
  await waitFor(() => expect(api.getAdminUserDetail).toHaveBeenCalledWith(first.email));
});

it('does not present an absent sign-in summary as zero usage', async () => {
  render(<AdminPortal />);
  await waitFor(() => expect(screen.getByText(/Sign-in data unavailable/)).toBeVisible());
  expect(screen.queryByText('No recorded sign-ins yet.')).toBeNull();
});
