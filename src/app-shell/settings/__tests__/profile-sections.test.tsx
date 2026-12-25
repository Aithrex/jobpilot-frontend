import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import ProfileTab from '../ProfileTab';

const api = vi.hoisted(() => ({
  getMemoryNotes: vi.fn(),
  saveMemoryNote: vi.fn(),
  deleteMemoryNote: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ apiService: api }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'River', email: 'user@example.test' } }),
}));
vi.mock('@/components/privacy/PrivacySettingsSection', () => ({
  PrivacySettingsSection: () => <section>Privacy controls</section>,
}));

const notes = {
  target_role: 'Designer',
  target_locations: 'Boston',
  work_mode: 'Hybrid',
  seniority: 'Senior',
  portfolio_focus: 'Show typography and brand work',
};
beforeEach(() => {
  vi.resetAllMocks();
  api.getMemoryNotes.mockResolvedValue({ data: { notes } });
  api.saveMemoryNote.mockResolvedValue({ data: { ok: true } });
});
function mount(hash = '') {
  render(
    <MemoryRouter initialEntries={['/app/settings/profile' + hash]}>
      <ProfileTab />
    </MemoryRouter>,
  );
}

it('keeps drafts across section changes and only writes the changed goal', async () => {
  const user = userEvent.setup();
  mount();
  const name = screen.getByLabelText('Full name');
  fireEvent.change(name, { target: { value: 'River Doe' } });
  await user.click(screen.getByRole('tab', { name: 'Job goals' }));
  fireEvent.change(await screen.findByLabelText('Target role'), { target: { value: 'Artist' } });
  await user.click(screen.getByRole('tab', { name: 'Personal' }));
  expect(screen.getByLabelText('Full name')).toHaveValue('River Doe');
  await user.click(screen.getByRole('tab', { name: 'Job goals' }));
  expect(screen.getByLabelText('Target role')).toHaveValue('Artist');
  await user.click(screen.getByRole('button', { name: 'Save job goals' }));
  expect(await screen.findByText('Job goals saved')).toBeVisible();
  expect(api.saveMemoryNote).toHaveBeenCalledTimes(1);
  expect(api.saveMemoryNote).toHaveBeenCalledWith('target_role', 'Artist');
  expect(api.deleteMemoryNote).not.toHaveBeenCalled();
});

it('keeps unloaded fields unavailable and retries a failed read without writing', async () => {
  api.getMemoryNotes.mockRejectedValueOnce(new Error('offline'));
  mount('#goals');
  expect(screen.queryByLabelText('Target role')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByLabelText('Target role')).toHaveValue('Designer');
  expect(api.saveMemoryNote).not.toHaveBeenCalled();
  expect(api.deleteMemoryNote).not.toHaveBeenCalled();
});

it.each(['#privacy', '#delete-account'])('opens account settings for %s', async (hash) => {
  mount(hash);
  expect(await screen.findByText('Privacy controls')).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Account' })).toHaveAttribute('aria-selected', 'true');
});
