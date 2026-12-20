/**
 * Every Gmail state says what is happening and what to do next, and one press
 * runs a whole check. These render the real card against a mocked API.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import GmailIntegration from '@/components/resume/GmailIntegration';
import { apiService } from '@/lib/api';
import type { GmailChange, GmailStatus } from '@/types/gmail';

vi.mock('@/lib/api', () => ({
  apiService: {
    getGmailStatus: vi.fn(),
    getGmailAuthUrl: vi.fn(),
    requestGmailAccess: vi.fn(),
    getGmailActivity: vi.fn(),
    undoGmailChange: vi.fn(),
    syncGmail: vi.fn(),
    pollGmailSyncJob: vi.fn(),
    disconnectGmail: vi.fn(),
    listGmailSuggestions: vi.fn(),
    applyGmailSuggestion: vi.fn(),
    dismissGmailSuggestion: vi.fn(),
  },
}));

const api = vi.mocked(apiService);

const CONNECTED: GmailStatus = {
  configured: true,
  connected: true,
  state: 'synced',
  gmail_address: 'me@example.test',
  last_synced_at: new Date().toISOString(),
  pending_suggestions: 0,
  tracked_applications: 4,
  auto_sync: { enabled: true, interval_hours: 6 },
  access: { mode: 'production', expires_at: null },
};

function status(overrides: Partial<GmailStatus>): GmailStatus {
  return { ...CONNECTED, ...overrides };
}

function renderCard(props: Parameters<typeof GmailIntegration>[0] = {}) {
  return render(
    <MemoryRouter>
      <GmailIntegration {...props} />
    </MemoryRouter>,
  );
}

const realLocation = window.location;
let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  api.listGmailSuggestions.mockResolvedValue({ data: { suggestions: [] } });
  api.getGmailActivity.mockResolvedValue({ data: { changes: [] } });
  assign = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { href: 'http://localhost/app/apply/tracker', assign },
  });
});

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
});

describe('not connected', () => {
  test('production ignores legacy invitation flags and offers direct support', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: { configured: true, connected: false, state: 'not_connected', pending_suggestions: 0,
        access: { mode: 'production', gate: 'invite', state: 'requested', google_email: 'old@example.test' } },
    });
    renderCard();
    expect(await screen.findByRole('button', { name: 'Connect Gmail' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Contact support' })).toBeInTheDocument();
    expect(screen.queryByText(/7 days|request sent|ask for access/i)).toBeNull();
  });

  test('a malformed sign-in destination never leaves Aspirely', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: { configured: true, connected: false, state: 'not_connected', pending_suggestions: 0 },
    });
    api.getGmailAuthUrl.mockResolvedValue({ data: { auth_url: 'https://accounts.google.com.example.test/start' } });
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole('button', { name: 'Connect Gmail' }));
    expect(assign).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was connected');
  });

  test('says what is read and what never happens, right where the user connects', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: {
        configured: true,
        connected: false,
        state: 'not_connected',
        pending_suggestions: 0,
        access: { mode: 'testing', expires_at: null },
      },
    });
    renderCard();
    expect(await screen.findByText('Keep this tracker up to date from Gmail')).toBeInTheDocument();
    expect(screen.getByText(/sends, deletes, moves or marks\s+email\. Access is read only/)).toBeInTheDocument();
    expect(screen.getByText(/never used for ads and never used to train AI/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute(
      'href',
      '/privacy#google-user-data',
    );
    // While Google has the app in Testing, the 7 day limit is said up front.
    expect(screen.getByText(/Google ends each Gmail connection after 7 days/)).toBeInTheDocument();
  });

  test('Connect Gmail sends the browser to the Google consent URL', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: { configured: true, connected: false, state: 'not_connected', pending_suggestions: 0 },
    });
    api.getGmailAuthUrl.mockResolvedValue({
      data: { auth_url: 'https://accounts.google.com/o/oauth2/v2/auth?state=abc' },
    });
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole('button', { name: 'Connect Gmail' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth?state=abc'),
    );
    // Connecting: the button stays busy and the page says where they are going.
    expect(screen.getByRole('button', { name: 'Opening Google...' })).toBeDisabled();
    expect(screen.getByText(/Opening Google\. Pick your account/)).toBeInTheDocument();
  });

  test('a failed start says nothing was connected and never shows the server text', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: { configured: true, connected: false, state: 'not_connected', pending_suggestions: 0 },
    });
    api.getGmailAuthUrl.mockResolvedValue({ error: 'KeyError: GMAIL_TOKEN_ENCRYPTION_KEY', status: 500 });
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole('button', { name: 'Connect Gmail' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was connected');
    expect(screen.queryByText(/KeyError/)).not.toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Connect Gmail' })).toBeEnabled();
  });
});

describe('needs reconnect', () => {
  test('an expired connection shows Reconnect instead of "connected", and Reconnect opens Google', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: status({
        state: 'needs_reconnect',
        needs_reconnect: true,
        reconnect_reason: 'expired_or_revoked',
        access: { mode: 'testing', expires_at: null },
      }),
    });
    api.getGmailAuthUrl.mockResolvedValue({ data: { auth_url: 'https://accounts.google.com/again' } });
    const user = userEvent.setup();
    renderCard();
    expect(await screen.findByText('Reconnect Gmail to keep updates coming')).toBeInTheDocument();
    expect(screen.queryByText('Gmail connected')).not.toBeInTheDocument();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Aspirely can no longer read me@example.test');
    expect(alert).toHaveTextContent('Google ends each test connection after 7 days');
    expect(screen.getByText(/No new email is read until you reconnect/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check Gmail now' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Reconnect Gmail' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://accounts.google.com/again'));
  });

  test('a missing Gmail permission tells the user which box to tick', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: status({ state: 'needs_reconnect', needs_reconnect: true, reconnect_reason: 'permission_missing' }),
    });
    renderCard();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'tick the box that lets Aspirely view your email messages',
    );
  });

  test('a reason this build does not know falls back to the general reconnect wording', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: status({ state: 'needs_reconnect', needs_reconnect: true, reconnect_reason: 'something_new' }),
    });
    renderCard();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The saved access no longer works. Reconnect to create a new one.',
    );
    expect(screen.getByRole('button', { name: 'Reconnect Gmail' })).toBeEnabled();
  });

  test('a check refused for reconnect reloads the status rather than showing an error code', async () => {
    api.getGmailStatus
      .mockResolvedValueOnce({ data: status({ state: 'synced' }) })
      .mockResolvedValue({
        data: status({ state: 'needs_reconnect', needs_reconnect: true, reconnect_reason: 'expired_or_revoked' }),
      });
    api.syncGmail.mockResolvedValue({
      error: 'Reconnect Gmail',
      status: 409,
      errorPayload: { code: 'gmail_reconnect_required' },
    });
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole('button', { name: 'Check Gmail now' }));
    expect(await screen.findByRole('button', { name: 'Reconnect Gmail' })).toBeInTheDocument();
  });
});

describe('connected', () => {
  test('tracker keeps the timestamp and check visible with connection details behind Settings', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: status({ access: { mode: 'testing', expires_at: '2026-11-22T15:00:00Z' },
        auto_sync: { enabled: true, interval_hours: 0.5 } }),
    });
    renderCard({ inline: true });
    expect(await screen.findByRole('button', { name: 'Check now' })).toBeEnabled();
    expect(screen.getByText(/Last checked/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
    const settings = screen.getByRole('button', { name: 'Gmail settings' });
    expect(settings).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(settings);
    expect(settings).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeEnabled();
    const facts = screen.getByRole('list', { name: 'Gmail settings' });
    expect(facts).toHaveTextContent('Read only');
    expect(facts).toHaveTextContent('Every 30 minutes');
    expect(facts).toHaveTextContent('Reconnect by Nov 22');
    expect(facts.closest('details')).toBeNull();
  });

  test('a paused check with automatic sync off never promises a background retry', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: status({ state: 'paused', auto_sync: { enabled: false, interval_hours: 6 } }),
    });
    renderCard();
    expect(await screen.findByRole('button', { name: 'Continue now' })).toBeEnabled();
    expect(screen.getByRole('list', { name: 'Gmail settings' })).toHaveTextContent('Manual checks');
    expect(screen.getByRole('status')).not.toHaveTextContent(/itself|30 minutes/);
  });

  test('a reconnect catches up even if there was a previous sync, preserving router state', async () => {
    const oldState = window.history.state;
    window.history.replaceState({ key: 'tracker' }, '');
    const history = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    try {
      window.location.href = 'http://localhost/app/apply/tracker?gmail=linked&view=board';
      api.getGmailStatus.mockResolvedValue({ data: status({}) });
      api.syncGmail.mockResolvedValue({ data: { ok: true, run_id: 'new-run', status: 'started' } });
      renderCard();
      await waitFor(() => expect(api.syncGmail).toHaveBeenCalledTimes(1));
      expect(history).toHaveBeenCalledWith({ key: 'tracker' }, '', 'http://localhost/app/apply/tracker?view=board');
    } finally {
      history.mockRestore();
      window.history.replaceState(oldState, '');
    }
  });

  test('never checked: says nothing was read yet and that one press does the whole check', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: status({ state: 'never_synced', last_synced_at: null }),
    });
    renderCard();
    expect(await screen.findByText(/Not checked yet/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'One press reads the last 60 days for replies to your 4 applications.',
    );
    expect(screen.getByText('Every 6 hours')).toBeInTheDocument();
  });

  test('an empty tracker is explained, with where to add an application', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: status({
        tracked_applications: 0,
        last_synced_at: null,
        state: 'synced',
        last_sync_summary: {
          messages_scanned: 0,
          auto_applied: 0,
          suggested: 0,
          ignored: 0,
          outcome: 'no_applications',
        },
      }),
    });
    renderCard();
    const result = await screen.findByRole('status');
    expect(result).toHaveTextContent('Your tracker is empty. No email was read.');
    expect(within(result).getByRole('link', { name: 'Find jobs' })).toHaveAttribute('href', '/app/jobs/for-you');
    expect(within(result).getByRole('link', { name: 'tailor a resume' })).toHaveAttribute(
      'href',
      '/app/resume/tailor',
    );
    expect(screen.queryByText(/Scanned 0/)).not.toBeInTheDocument();
  });

  test.each([
    ['no_mail', { messages_scanned: 0 }, 'No new application emails since the last check.'],
    [
      'no_matches',
      { messages_scanned: 212 },
      'Checked 212 emails. No matches for your 4 tracked applications.',
    ],
    [
      'up_to_date',
      { messages_scanned: 9 },
      'Checked 9 emails. Your tracker is up to date.',
    ],
  ] as const)('a check that found nothing says why (%s)', async (outcome, counts, sentence) => {
    api.getGmailStatus.mockResolvedValue({
      data: status({
        last_sync_summary: { auto_applied: 0, suggested: 0, ignored: 0, ...counts, outcome },
      }),
    });
    renderCard();
    expect(await screen.findByRole('status')).toHaveTextContent(sentence);
  });

  test('the 7 day Google limit is shown as the date the connection ends', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: status({ access: { mode: 'testing', expires_at: '2026-11-22T15:00:00Z' } }),
    });
    renderCard();
    expect(await screen.findByText(/Reconnect by Nov 22/)).toBeInTheDocument();
  });

  test('a failed check shows the server sentence and a next step', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: status({
        sync: {
          run_id: 'run-1',
          state: 'failed',
          error_code: 'gmail_policy_blocked',
          error: 'Your Google Workspace policy blocks Gmail access.',
        },
      }),
    });
    renderCard();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Your Google Workspace policy blocks Gmail access.');
    expect(alert).toHaveTextContent('connect a personal Gmail instead');
    expect(screen.getByRole('button', { name: 'Check Gmail now' })).toBeEnabled();
  });

  test('too many starts is a calm wait message, not a failure', async () => {
    api.getGmailStatus.mockResolvedValue({ data: status({}) });
    api.syncGmail.mockResolvedValue({
      error: 'Sync rate limit hit.',
      status: 429,
      errorPayload: { code: 'rate_limited' },
    });
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole('button', { name: 'Check Gmail now' }));
    expect(await screen.findByText(/Wait about 5 minutes, then try again/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('one press runs the whole check', () => {
  test('an existing background check refreshes the Settings review queue on completion', async () => {
    api.getGmailStatus.mockResolvedValueOnce({
      data: status({ state: 'syncing', sync: { run_id: 'bg', state: 'running' } }),
    }).mockResolvedValue({
      data: status({ state: 'synced', sync: { run_id: 'bg', state: 'completed' } }),
    });
    renderCard();
    await screen.findByText('Checking your Gmail');
    await waitFor(() => expect(api.listGmailSuggestions).toHaveBeenCalledTimes(2));
  });

  test('progress comes from the status, the tracker catches up, and the result is stated', async () => {
    const onSyncComplete = vi.fn();
    const running = (scanned: number, moved: number) =>
      status({
        state: 'syncing',
        pending_suggestions: null,
        sync: {
          run_id: 'run-9',
          state: 'running',
          messages_scanned: scanned,
          auto_applied: moved,
          suggested: 0,
        },
      });
    api.getGmailStatus
      .mockResolvedValueOnce({ data: status({ state: 'never_synced', last_synced_at: null }) })
      .mockResolvedValueOnce({ data: running(50, 0) })
      .mockResolvedValueOnce({ data: running(100, 1) })
      .mockResolvedValueOnce({
        data: status({
          state: 'synced',
          pending_suggestions: null,
          sync: { run_id: 'run-9', state: 'completed', messages_scanned: 130, auto_applied: 1, suggested: 2 },
        }),
      })
      .mockResolvedValue({
        data: status({
          state: 'synced',
          pending_suggestions: 2,
          last_sync_summary: {
            messages_scanned: 130,
            auto_applied: 1,
            suggested: 2,
            ignored: 127,
            outcome: 'updated',
          },
        }),
      });
    api.syncGmail.mockResolvedValue({
      data: { ok: true, job_id: 'job-1', run_id: 'run-9', status: 'started' },
      status: 202,
    });
    renderCard({ onSyncComplete });
    const button = await screen.findByRole('button', { name: 'Check Gmail now' });
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(button);
    });
    expect(screen.getByRole('button', { name: 'Checking...' })).toBeDisabled();
    expect(screen.getByRole('progressbar', { name: 'Checking Gmail' })).toBeInTheDocument();
    expect(screen.getByText(/You can leave this page or close the tab/)).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByText(/50 emails read so far\. 0 statuses updated/)).toBeInTheDocument();
    expect(api.getGmailStatus).toHaveBeenLastCalledWith(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByText(/100 emails read so far\. 1 status updated/)).toBeInTheDocument();
    // A status moved mid-check, so the tracker is told before the check ends.
    expect(onSyncComplete).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByRole('button', { name: 'Check Gmail now' })).toBeEnabled();
    expect(screen.getByText('Checked 130 emails · 1 status updated · 2 flagged for review')).toBeInTheDocument();
    expect(onSyncComplete).toHaveBeenCalledTimes(2);
    // The job was never polled, and no one was asked to press Continue.
    expect(api.pollGmailSyncJob).not.toHaveBeenCalled();
    expect(api.syncGmail).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /continue/i })).not.toBeInTheDocument();
  });

  test('a check already running when the page opens shows its progress without a press', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: status({
        state: 'syncing',
        sync: {
          run_id: 'run-bg',
          trigger: 'scheduled',
          state: 'running',
          messages_scanned: 20,
          auto_applied: 0,
          suggested: 1,
        },
      }),
    });
    renderCard();
    expect(await screen.findByText('Checking your Gmail')).toBeInTheDocument();
    expect(screen.getByText(/20 emails read so far\. 0 statuses updated, 1 waiting for your review\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Checking...' })).toBeDisabled();
    expect(api.syncGmail).not.toHaveBeenCalled();
  });
});

describe('what Gmail changed', () => {
  const change: GmailChange = {
    suggestion_id: 'sg-1',
    record_id: 'rec-1',
    company: 'Acme',
    title: 'Platform Engineer',
    from_status: 'applied',
    to_status: 'interviewing',
    subject: 'Interview availability for Platform Engineer',
    applied_at: new Date().toISOString(),
    undoable: true,
    undone: false,
  };

  test('lists each automatic move with its email, and Undo puts it back', async () => {
    const onSyncComplete = vi.fn();
    api.getGmailStatus.mockResolvedValue({ data: status({}) });
    api.getGmailActivity
      .mockResolvedValueOnce({ data: { changes: [change] } })
      .mockResolvedValue({ data: { changes: [{ ...change, undoable: false, undone: true }] } });
    api.undoGmailChange.mockResolvedValue({ data: { suggestion: {} as never, restored_status: 'applied' } });
    const user = userEvent.setup();
    renderCard({ onSyncComplete });

    const list = await screen.findByRole('region', { name: 'What Gmail changed' });
    expect(within(list).getByText('Platform Engineer')).toBeInTheDocument();
    expect(list).toHaveTextContent('Moved from Applied to Interviewing');
    expect(list).toHaveTextContent('Because of the email: Interview availability for Platform Engineer');

    await user.click(within(list).getByRole('button', { name: 'Undo the change to Platform Engineer' }));
    expect(api.undoGmailChange).toHaveBeenCalledWith('sg-1');
    expect(await within(list).findByText('Undone')).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument();
    // The tracker row has to move back too.
    expect(onSyncComplete).toHaveBeenCalled();
  });

  test('an application changed since cannot be undone, and says so plainly', async () => {
    api.getGmailStatus.mockResolvedValue({ data: status({}) });
    api.getGmailActivity.mockResolvedValue({ data: { changes: [change] } });
    api.undoGmailChange.mockResolvedValue({
      error: 'conflict',
      status: 409,
      errorPayload: { code: 'status_changed' },
    });
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole('button', { name: 'Undo the change to Platform Engineer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This application was changed again after Gmail moved it, so there is nothing to undo.',
    );
    expect(screen.queryByText('conflict')).not.toBeInTheDocument();
  });

  test('a backend without the activity route shows no list and no error', async () => {
    api.getGmailStatus.mockResolvedValue({ data: status({}) });
    api.getGmailActivity.mockResolvedValue({ error: 'HTTP 404', status: 404 });
    renderCard();
    await screen.findByText('Gmail connected');
    expect(screen.queryByRole('region', { name: 'What Gmail changed' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

/**
 * While Google limits Aspirely to accounts added by hand, a person who is not
 * on the list would be stopped on Google's own page. So the card asks for the
 * address first and offers Connect only once it has been added.
 */
describe('early access', () => {
  const WAITING_ROOM: GmailStatus = status({
    connected: false,
    state: 'not_connected',
    gmail_address: null,
    access: { mode: 'testing', expires_at: null, gate: 'invite', state: 'none', google_email: null },
  });

  test('nobody is sent to Google before asking: the card takes an address instead', async () => {
    api.getGmailStatus.mockResolvedValue({ data: WAITING_ROOM });
    api.requestGmailAccess.mockResolvedValue({
      data: {
        access: {
          mode: 'testing',
          gate: 'invite',
          state: 'requested',
          google_email: 'priya@gmail.test',
          requested_at: '2026-11-16T10:00:00+00:00',
        },
      },
    });
    const user = userEvent.setup();
    renderCard();

    await screen.findByText('Keep this tracker up to date from Gmail');
    expect(screen.queryByRole('button', { name: 'Connect Gmail' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask for access' })).toBeDisabled();

    await user.type(screen.getByLabelText('Your Google address'), ' priya@gmail.test ');
    await user.click(screen.getByRole('button', { name: 'Ask for access' }));

    expect(api.requestGmailAccess).toHaveBeenCalledWith('priya@gmail.test');
    const note = await screen.findByRole('status');
    expect(note).toHaveTextContent('priya@gmail.test');
    expect(note).toHaveTextContent('We email you once it is added');
    expect(api.getGmailAuthUrl).not.toHaveBeenCalled();
  });

  test('a request already made is shown as waiting, and the address can be changed', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: {
        ...WAITING_ROOM,
        access: { mode: 'testing', gate: 'invite', state: 'requested', google_email: 'old@gmail.test' },
      },
    });
    const user = userEvent.setup();
    renderCard();

    expect(await screen.findByRole('status')).toHaveTextContent('old@gmail.test');
    await user.click(screen.getByRole('button', { name: 'Use a different address' }));
    expect(screen.getByLabelText('Your Google address')).toHaveValue('old@gmail.test');
  });

  test('a refused address is explained in words and nothing is lost', async () => {
    api.getGmailStatus.mockResolvedValue({ data: WAITING_ROOM });
    api.requestGmailAccess.mockResolvedValue({ error: 'gmail_address_invalid', status: 400 });
    const user = userEvent.setup();
    renderCard();

    await user.type(await screen.findByLabelText('Your Google address'), 'priya@gmail');
    await user.click(screen.getByRole('button', { name: 'Ask for access' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Enter the full Google address');
    expect(alert).not.toHaveTextContent('gmail_address_invalid');
    expect(screen.getByLabelText('Your Google address')).toHaveValue('priya@gmail');
  });

  test('once the address is added, Connect appears and names the account to choose', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: {
        ...WAITING_ROOM,
        access: { mode: 'testing', gate: 'invite', state: 'approved', google_email: 'priya@gmail.test' },
      },
    });
    renderCard();

    expect(await screen.findByRole('button', { name: 'Connect Gmail' })).toBeEnabled();
    expect(screen.getByText(/On Google's screen choose/)).toHaveTextContent('priya@gmail.test');
    expect(screen.queryByRole('button', { name: 'Ask for access' })).not.toBeInTheDocument();
  });

  test('a backend that sends no gate still offers Connect, as it always did', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: { ...WAITING_ROOM, access: { mode: 'testing', expires_at: null } },
    });
    renderCard();
    expect(await screen.findByRole('button', { name: 'Connect Gmail' })).toBeEnabled();
  });
});

describe('connect first (gate "try", the default while Google is in testing)', () => {
  const TRY: GmailStatus = status({
    connected: false,
    state: 'not_connected',
    gmail_address: null,
    access: { mode: 'testing', expires_at: null, gate: 'try', state: 'none', google_email: null, attempted_at: null },
  });

  test('an address already added is shown immediately when asking, without a stale request form', async () => {
    api.getGmailStatus.mockResolvedValue({ data: TRY });
    api.requestGmailAccess.mockResolvedValue({
      data: { access: { mode: 'testing', gate: 'try', state: 'approved', google_email: 'me@gmail.test' } },
    });
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole('button', { name: /can.t connect/i }));
    await user.type(screen.getByLabelText('Your Google address'), 'me@gmail.test');
    await user.click(screen.getByRole('button', { name: 'Ask for access' }));
    expect(await screen.findByText(/On Google's screen choose/)).toHaveTextContent('me@gmail.test');
    expect(screen.queryByLabelText('Your Google address')).not.toBeInTheDocument();
  });

  test('a browser Back from Google restores controls and loads the access request option', async () => {
    api.getGmailStatus.mockResolvedValueOnce({ data: TRY }).mockResolvedValue({
      data: { ...TRY, access: { ...TRY.access!, attempted_at: '2026-11-16T10:00:00+00:00' } },
    });
    api.getGmailAuthUrl.mockResolvedValue({ data: { auth_url: 'https://accounts.google.com/start' } });
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole('button', { name: 'Connect Gmail' }));
    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }));
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(screen.getByLabelText('Your Google address')).toBeInTheDocument();
  });

  test('everyone gets Connect, with a quiet way to ask if Google blocks them', async () => {
    api.getGmailStatus.mockResolvedValue({ data: TRY });
    const user = userEvent.setup();
    renderCard();
    expect(await screen.findByRole('button', { name: 'Connect Gmail' })).toBeEnabled();
    expect(screen.queryByLabelText('Your Google address')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /can't connect\? ask for access/i }));
    expect(screen.getByLabelText('Your Google address')).toBeInTheDocument();
  });

  test('back from Google without a connection: asking is offered at once', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: { ...TRY, access: { ...TRY.access!, attempted_at: '2026-11-16T10:00:00+00:00' } },
    });
    renderCard();
    expect(await screen.findByText(/Did Google say access is blocked\?/)).toBeInTheDocument();
    expect(screen.getByLabelText('Your Google address')).toBeInTheDocument();
    // Connect steps back: asking is the next step now.
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  test('after asking, the request is shown and Connect stays for when it is added', async () => {
    api.getGmailStatus.mockResolvedValue({
      data: { ...TRY, access: { ...TRY.access!, state: 'requested', google_email: 'priya@gmail.test' } },
    });
    renderCard();
    expect(await screen.findByRole('status')).toHaveTextContent('priya@gmail.test');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });
});
