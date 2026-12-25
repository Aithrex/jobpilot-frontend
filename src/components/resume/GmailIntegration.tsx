/**
 * The Gmail connection: connect, check, see what changed, reconnect.
 *
 * Every screen is chosen by one field, `status.state`, and every screen says
 * what is happening and what to do next. A check is one press: the server
 * reads batch after batch by itself, so this component only watches
 * `status.sync` and never asks the user to press Continue.
 */
import { confirmAction } from '@/components/ui/confirm';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { CalendarClock, Mail, MailCheck, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';

import { apiService } from '@/lib/api';
import { CONTACT_EMAIL } from '@/lib/legal';
import { cn } from '@/lib/utils';
import GmailActivity from '@/components/resume/GmailActivity';
import GmailSuggestions, {
  GmailReviewLoadError,
  useGmailSuggestions,
} from '@/components/resume/GmailSuggestions';
import {
  formatDay,
  formatRelative,
  gmailErrorCode,
  gmailStateOf,
  plural,
  startGmailConnect,
} from '@/components/resume/gmailState';
import type {
  GmailAccess,
  GmailChange,
  GmailStatus,
  GmailSyncRun,
  GmailSyncSummary,
} from '@/types/gmail';

const PRIMARY_BTN =
  'rounded-lg bg-primary px-3 py-2 text-label font-semibold text-primary-foreground shadow-soft transition-colors hover:bg-primary/90 disabled:opacity-60';
const QUIET_BTN =
  'rounded-lg border border-border px-2.5 py-2 text-label font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-60';
const TEXT_LINK =
  'rounded font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Short waits first (a routine check takes seconds), longer ones for a first scan of a big inbox. */
function pollDelayMs(attempt: number): number {
  if (attempt < 3) return 2000;
  if (attempt < 8) return 3000;
  if (attempt < 16) return 5000;
  return 8000;
}
/** About 50 minutes. Past that the page stops watching; the check itself carries on. */
const MAX_POLLS = 400;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Notice = { tone: 'error' | 'info'; text: string };

/** What Aspirely reads, keeps and never does. In view wherever the user connects. */
function GmailPromises() {
  return (
    <ul className="mt-2 list-disc space-y-1 pl-5 text-label text-muted-foreground">
      <li>
        The first scan looks for application emails from the past 60 days, excluding Promotions and Social.
      </li>
      <li>
        Matches keep the sender, subject, date and a short excerpt.
      </li>
      <li>
        Aspirely never sends, deletes, moves or marks email. Access is read only.
      </li>
      <li>
        Gmail data is only for tracking. It is never sold, never used for ads and never used to train AI
        models. See Google's Limited Use terms in our{' '}
        <Link to="/privacy#google-user-data" className={TEXT_LINK}>
          Privacy policy
        </Link>
      </li>
      <li>
        Disconnect anytime to delete saved access.
      </li>
    </ul>
  );
}

/** Why the last finished check ended the way it did, in one or two sentences. */
function ResultLine({ summary, tracked }: { summary: GmailSyncSummary; tracked: number | undefined }) {
  const scanned = summary.messages_scanned ?? 0;
  const emails = plural(scanned, 'email', 'emails');
  const apps = tracked ?? summary.tracked_applications;
  switch (summary.outcome) {
    case 'no_applications':
      return (
        <>
          Your tracker is empty. No email was read.{' '}
          <Link to="/app/jobs/for-you" className={TEXT_LINK}>
            Find jobs
          </Link>{' '}
          or{' '}
          <Link to="/app/resume/tailor" className={TEXT_LINK}>
            tailor a resume
          </Link>{' '}
          to start tracking.
        </>
      );
    case 'no_mail':
      return summary.window_days ? (
        <>
          No application emails found in the last{' '}
          {summary.window_days} days.
        </>
      ) : (
        <>No new application emails since the last check.</>
      );
    case 'no_matches':
      return (
        <>
          Checked {emails}. No matches for{' '}
          {apps ? `your ${plural(apps, 'tracked application', 'tracked applications')}` : 'your tracked applications'}.
        </>
      );
    case 'up_to_date':
      return (
        <>
          Checked {emails}. Your tracker is up to date.
        </>
      );
    default:
      // Both 'updated' and older backends that send counts with no outcome.
      return (
        <>
          Checked {emails} · {plural(summary.auto_applied ?? 0, 'status', 'statuses')}{' '}
          updated · {summary.suggested ?? 0} flagged for review
        </>
      );
  }
}

/** The next step after a failed check, by machine code. The sentence above it comes from the server. */
function failureNextStep(code?: string | null): string {
  switch (code) {
    case 'gmail_rate_limited':
      return 'Google asked Aspirely to slow down. Wait a minute, then check again. Nothing was lost.';
    case 'gmail_unavailable':
      return 'This is a problem on our side, not with your account. Try again later.';
    case 'gmail_policy_blocked':
      return 'A school or company Google account can block this. Ask its administrator, or connect a personal Gmail instead.';
    case 'gmail_time_limit':
      return 'Check again to carry on from where it stopped.';
    default:
      return 'Your tracker was not changed by the failed check. Try again in a few minutes.';
  }
}

function reconnectReason(status: GmailStatus): string {
  switch (status.reconnect_reason) {
    case 'permission_missing':
      return "Aspirely was connected without permission to read Gmail. Reconnect, and on Google's screen tick the box that lets Aspirely view your email messages.";
    case 'expired_or_revoked':
      return status.access?.mode === 'testing'
        ? 'Google ends each test connection after 7 days.'
        : 'Google no longer accepts the saved access. This happens when access is removed in your Google account, or after a Google password change.';
    default:
      // A reason this build does not know still gets a true sentence.
      return 'The saved access no longer works. Reconnect to create a new one.';
  }
}

/**
 * Asking to be let in. While Google's screen is in testing it lets through
 * only addresses added by hand. Everyone may try Connect first; whoever Google
 * stops asks here, and the owner adds the address.
 */
function GmailAccessRequest({
  access,
  inline,
  onChanged,
}: {
  access: GmailAccess;
  inline: boolean;
  onChanged: (next: GmailAccess) => void;
}) {
  const waiting = access.state === 'requested';
  const [address, setAddress] = useState(access.google_email || '');
  const [editing, setEditing] = useState(!waiting);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    setSending(true);
    setProblem(null);
    const resp = await apiService.requestGmailAccess(address.trim());
    setSending(false);
    if (resp.error || !resp.data) {
      setProblem(
        resp.status === 400
          ? 'Enter the full Google address, like name@gmail.com.'
          : resp.status === 429
            ? 'Too many attempts. Wait an hour before trying again.'
            : 'Your request could not be saved. Try again in a moment.',
      );
      return;
    }
    setEditing(resp.data.access.state === 'none');
    onChanged(resp.data.access);
  };

  if (waiting && !editing) {
    return (
      <div role="status" className="mt-3 flex items-start gap-2.5 rounded-lg bg-signal-tint px-3 py-2.5">
        <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-signal" aria-hidden />
        <div className="min-w-0 text-label text-foreground">
          <p>
            Request sent for <span className="break-all font-semibold">{access.google_email}</span>.
            We email you once it is added.
          </p>
          <button type="button" onClick={() => setEditing(true)} className={cn(QUIET_BTN, 'mt-1 px-0')}>
            Use a different address
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={send} className="mt-3 rounded-lg border border-border bg-muted/40 p-3">
      <label className="block text-label font-medium text-foreground" htmlFor="gmail-access-address">
        Your Google address
      </label>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <input
          id="gmail-access-address"
          type="email"
          required
          autoComplete="email"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="name@gmail.com"
          className={cn(
            'h-10 min-w-0 flex-1 basis-56 rounded-lg border border-input bg-background px-3 text-body text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            inline && 'sm:max-w-xs',
          )}
        />
        <button type="submit" disabled={sending || !address.trim()} className={PRIMARY_BTN}>
          {sending ? 'Sending...' : 'Ask for access'}
        </button>
        {waiting && (
          <button type="button" onClick={() => setEditing(false)} className={QUIET_BTN}>
            Cancel
          </button>
        )}
      </div>
      {problem && (
        <p role="alert" className="mt-2 text-label text-destructive">
          {problem}
        </p>
      )}
      <p className="mt-2 text-label text-muted-foreground">
        Use the same account you pick on Google's screen.
      </p>
    </form>
  );
}

export default function GmailIntegration({
  onSyncComplete,
  showReviewQueue = true,
  inline = false,
}: {
  onSyncComplete?: () => void;
  showReviewQueue?: boolean;
  /**
   * No card of its own, for a parent that already draws the box (the tracker
   * header). Same states and same words as Settings, in less space.
   */
  inline?: boolean;
}) {
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusError, setStatusError] = useState(false);
  const [linking, setLinking] = useState(false);
  // "Google said access blocked?" opens the ask-for-access form by hand.
  const [askOpen, setAskOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [following, setFollowing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsId = useId();
  const [showSuggestions, setShowSuggestions] = useState(true);
  const [changes, setChanges] = useState<GmailChange[]>([]);
  const [undoBusyId, setUndoBusyId] = useState<string | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);

  const onChangedRef = useRef(onSyncComplete);
  onChangedRef.current = onSyncComplete;

  const loadStatus = useCallback(async (): Promise<GmailStatus | null> => {
    const resp = await apiService.getGmailStatus();
    setLoading(false);
    if (resp.data) {
      setStatus(resp.data);
      setStatusError(false);
      return resp.data;
    }
    if (resp.error) setStatusError(true);
    return null;
  }, []);

  /** An older backend has no activity route; that is "no changes", not an error. */
  const loadActivity = useCallback(async () => {
    const resp = await apiService.getGmailActivity?.();
    if (resp?.data && Array.isArray(resp.data.changes)) setChanges(resp.data.changes);
  }, []);

  const {
    suggestions,
    busyId,
    apply: handleApply,
    dismiss: handleDismiss,
    reload: loadSuggestions,
    setSuggestions,
    loadError: suggestionsError,
  } = useGmailSuggestions(showReviewQueue && Boolean(status?.connected), onSyncComplete);
  // The initial watcher may start before the first connected render enables this hook.
  const reloadQueue = useRef(loadSuggestions);
  reloadQueue.current = loadSuggestions;

  // One watcher at a time; a newer one, or unmount, retires the older.
  const watchRef = useRef<{ cancelled: boolean } | null>(null);
  useEffect(
    () => () => {
      if (watchRef.current) watchRef.current.cancelled = true;
      watchRef.current = null;
    },
    [],
  );

  const finishWatching = useCallback(async () => {
    watchRef.current = null;
    setFollowing(false);
    await Promise.all([loadStatus(), reloadQueue.current(), loadActivity()]);
    onChangedRef.current?.();
  }, [loadStatus, loadActivity]);

  /** Watch a run until it stops running. Progress comes from the status, not from a job. */
  const watchRun = useCallback(
    async (runId: string | null) => {
      if (watchRef.current) watchRef.current.cancelled = true;
      const me = { cancelled: false };
      watchRef.current = me;
      setFollowing(true);
      let lastCounts: string | null = null;
      for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
        await sleep(pollDelayMs(attempt));
        if (me.cancelled) return;
        const resp = await apiService.getGmailStatus(true);
        if (me.cancelled) return;
        // A network blip during a long check is not the check failing.
        if (!resp.data) continue;
        const next = resp.data;
        setStatus((prev) => ({
          ...next,
          pending_suggestions: next.pending_suggestions ?? prev?.pending_suggestions ?? 0,
        }));
        const run = next.sync;
        const counts = `${run?.auto_applied ?? 0}:${run?.suggested ?? 0}`;
        const running = run?.state === 'running' || gmailStateOf(next) === 'syncing';
        // The tracker catches up while the check is still reading. Once it has
        // stopped, the refresh below does that.
        if (running && lastCounts !== null && counts !== lastCounts) onChangedRef.current?.();
        lastCounts = counts;
        // The run we started may not be visible on the very first read.
        const ours = !runId || run?.run_id === runId;
        if (!running && (ours || attempt >= 3)) break;
      }
      if (me.cancelled) return;
      await finishWatching();
    },
    [finishWatching],
  );

  /** An older backend answers with a job and no run: watch the job instead. */
  const watchJob = useCallback(
    async (jobId: string) => {
      if (watchRef.current) watchRef.current.cancelled = true;
      const me = { cancelled: false };
      watchRef.current = me;
      setFollowing(true);
      let failure: string | null = null;
      for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
        await sleep(pollDelayMs(attempt));
        if (me.cancelled) return;
        const poll = await apiService.pollGmailSyncJob(jobId);
        if (me.cancelled) return;
        if (poll.error) continue;
        if (poll.data?.status === 'completed') break;
        if (poll.data?.status === 'failed') {
          failure = poll.data.error || 'The check failed.';
          break;
        }
      }
      if (me.cancelled) return;
      if (failure) setNotice({ tone: 'error', text: `${failure} ${failureNextStep(null)}` });
      await finishWatching();
    },
    [finishWatching],
  );

  const handleSync = useCallback(async () => {
    setStarting(true);
    setNotice(null);
    const resp = await apiService.syncGmail();
    setStarting(false);
    if (resp.error || !resp.data) {
      const code = gmailErrorCode(resp);
      if (code === 'gmail_reconnect_required' || code === 'gmail_not_connected') {
        // The status now says so, with the reason and a Reconnect button.
        await loadStatus();
        return;
      }
      if (resp.status === 429 || code === 'rate_limited') {
        setNotice({
          tone: 'info',
          text: 'You have started several checks in the last few minutes. Wait about 5 minutes, then try again. Your tracker and the last results are unchanged.',
        });
        return;
      }
      if (code === 'gmail_unavailable') {
        setNotice({
          tone: 'error',
          text: 'Gmail checks are switched off on Aspirely right now. This is on our side. Try again later.',
        });
        await loadStatus();
        return;
      }
      setNotice({
        tone: 'error',
        text: 'The check could not start. Nothing was changed. Try again in a moment.',
      });
      return;
    }
    if (resp.data.run_id || resp.data.already_running) {
      void watchRun(resp.data.run_id ?? null);
    } else if (resp.data.job_id) {
      void watchJob(resp.data.job_id);
    } else {
      await loadStatus();
    }
  }, [loadStatus, watchRun, watchJob]);

  // First load. A check may already be running (the background check, or
  // another tab), so pick its progress up. Arriving from Google's screen, start
  // the first check without a second press.
  const refreshConnection = useCallback(async () => {
    const first = await loadStatus();
    if (!first) return;
    if (first.connected) void loadActivity();
    const url = new URL(window.location.href);
    const justLinked = url.searchParams.get('gmail') === 'linked';
    if (justLinked) {
      url.searchParams.delete('gmail');
      window.history.replaceState(window.history.state, '', url.toString());
    }
    const state = gmailStateOf(first);
    if (state === 'syncing') {
      void watchRun(first.sync?.run_id ?? null);
    } else if (justLinked && first.connected && state !== 'needs_reconnect') {
      toast.success('Gmail connected.');
      if (first.tracked_applications !== 0) void handleSync();
    }
  }, [loadStatus, loadActivity, watchRun, handleSync]);

  const bootRef = useRef(false);
  useEffect(() => {
    if (!bootRef.current) {
      bootRef.current = true;
      void refreshConnection();
    }
    // A browser Back after Google blocks access can restore the frozen, busy card.
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setLinking(false);
      void refreshConnection();
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, [refreshConnection]);

  const handleConnect = useCallback(async () => {
    setLinking(true);
    setNotice(null);
    const error = await startGmailConnect(() => apiService.getGmailAuthUrl());
    if (error) {
      setLinking(false);
      setNotice({ tone: 'error', text: error });
      void loadStatus();
    }
    // On success the browser is leaving for Google; keep the button busy.
  }, [loadStatus]);

  const handleDisconnect = useCallback(async () => {
    const confirmed = await confirmAction({
      title: 'Disconnect Gmail?',
      description:
        'Aspirely deletes the access it saved and stops reading your email. Updates still waiting for your review are discarded. Your applications stay as they are.',
      confirmLabel: 'Disconnect Gmail',
      destructive: true,
    });
    if (!confirmed) return;
    const resp = await apiService.disconnectGmail();
    if (resp.error) {
      setNotice({ tone: 'error', text: 'Gmail could not be disconnected. Try again in a moment.' });
      return;
    }
    if (watchRef.current) watchRef.current.cancelled = true;
    watchRef.current = null;
    setFollowing(false);
    setSuggestions([]);
    setNotice(null);
    await loadStatus();
    onChangedRef.current?.();
    toast.success('Gmail disconnected.');
  }, [loadStatus, setSuggestions]);

  const handleUndo = useCallback(
    async (change: GmailChange) => {
      setUndoBusyId(change.suggestion_id);
      setUndoError(null);
      const resp = await apiService.undoGmailChange(change.suggestion_id);
      setUndoBusyId(null);
      if (resp.error) {
        const code = gmailErrorCode(resp);
        setUndoError(
          code === 'status_changed'
            ? 'This application was changed again after Gmail moved it, so there is nothing to undo. Set its status in the tracker instead.'
            : code === 'not_undoable'
              ? 'This change was already undone.'
              : 'The change could not be undone. Try again, or set the status in the tracker.',
        );
        await loadActivity();
        return;
      }
      const role = change.title || 'the application';
      toast.success(`Undone. ${role} is back to its earlier status.`);
      await loadActivity();
      onChangedRef.current?.();
    },
    [loadActivity],
  );

  const shell = inline ? 'px-4 py-3' : 'rounded-2xl border border-border bg-card p-4 shadow-soft';

  // Loading - a stable-height stand-in so nothing shifts.
  if (loading) {
    return (
      <div className={cn(shell, inline && 'min-h-52 sm:min-h-32')} aria-hidden="true">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-muted" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="h-3 w-32 animate-pulse rounded bg-muted" />
            <div className="h-2.5 w-56 max-w-full animate-pulse rounded bg-muted" />
          </div>
        </div>
        {inline && (
          <div className="mt-4 space-y-3">
            <div className="h-9 w-32 animate-pulse rounded-xl bg-muted sm:hidden" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
          </div>
        )}
      </div>
    );
  }

  if (statusError && !status) {
    return (
      <div className={cn('flex flex-wrap items-center gap-1.5 text-label text-muted-foreground', shell)}>
        <span>Couldn't check your Gmail connection. Your tracker is not affected.</span>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void refreshConnection();
          }}
          className="font-semibold text-primary hover:underline"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!status) return null;

  const state = gmailStateOf(status);
  const run: GmailSyncRun | null = status.sync ?? null;
  const testing = status.access?.mode === 'testing';
  const expires = formatDay(status.access?.expires_at);
  const tracked = status.tracked_applications;
  const busy = starting || following || state === 'syncing';
  const failedRun = !busy && state !== 'needs_reconnect' && run?.state === 'failed' ? run : null;
  const summary = status.last_sync_summary ?? null;
  const autoSync = status.auto_sync?.enabled ? status.auto_sync : null;

  const icon = (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center bg-primary/10 text-primary',
        inline ? 'h-7 w-7 rounded-lg' : 'h-9 w-9 rounded-xl',
      )}
      aria-hidden="true"
    >
      <Mail className={inline ? 'size-4' : 'size-5'} />
    </div>
  );

  const row = (title: string, sub: ReactNode, actions: ReactNode) => (
    <div className="flex flex-wrap items-start gap-3">
      {icon}
      <div className="min-w-0 flex-1 basis-[calc(100%-3rem)] sm:basis-0">
        <p className={cn('font-semibold text-foreground', inline ? 'text-label' : 'text-body')}>{title}</p>
        <div className="mt-0.5 break-words text-label text-muted-foreground">{sub}</div>
      </div>
      {actions && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{actions}</div>}
    </div>
  );

  const noticeBlock = notice && (
    <p
      role={notice.tone === 'error' ? 'alert' : 'status'}
      className={cn('mt-3 text-label', notice.tone === 'error' ? 'text-destructive' : 'text-foreground')}
    >
      {notice.text}
    </p>
  );

  if (state === 'unavailable') {
    return (
      <section aria-label="Gmail connection" className={shell}>
        {row(
          'Gmail connection is switched off',
          <>
            No email is read. You can still update your tracker manually.
          </>,
          <button type="button" disabled className="rounded-lg bg-muted px-3 py-2 text-label font-semibold text-muted-foreground">
            Connect Gmail
          </button>,
        )}
      </section>
    );
  }

  if (state === 'not_connected') {
    const access = testing ? status.access : null;
    // An older backend sends no gate, and lets everyone through.
    const mustAsk = access?.gate === 'invite' && access.state !== 'approved';
    const chosen = access?.state === 'approved' ? access.google_email : null;
    // `try`: Connect first. Someone Google stopped comes back here without a
    // connection, and is offered Ask for access straight away.
    const tryGate = access?.gate === 'try';
    const blockedBefore = tryGate && !!access?.attempted_at && access.state === 'none';
    const showAsk = mustAsk || (tryGate && (blockedBefore || askOpen || access?.state === 'requested'));
    return (
      <section aria-label="Gmail connection" className={shell}>
        {row(
          'Keep this tracker up to date from Gmail',
          <>
            Track confirmations, interviews and rejections. Read only.
            {testing && <span className="block">Google ends each Gmail connection after 7 days during testing.</span>}
          </>,
          mustAsk ? null : (
            // After a blocked try or a request, asking is the next step and
            // Connect steps back to a quiet "Try again".
            <button
              type="button"
              onClick={handleConnect}
              disabled={linking}
              className={blockedBefore || access?.state === 'requested' ? QUIET_BTN : PRIMARY_BTN}
            >
              {linking ? 'Opening Google...' : blockedBefore || access?.state === 'requested' ? 'Try again' : 'Connect Gmail'}
            </button>
          ),
        )}
        {blockedBefore && (
          <p className="mt-3 flex items-start gap-2 text-label text-foreground">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
            <span>
              Did Google say access is blocked? Request an invite below.
            </span>
          </p>
        )}
        {showAsk && access && (
          <GmailAccessRequest
            access={access}
            inline={inline}
            onChanged={(next) => {
              setAskOpen(false);
              setStatus((prev) => (prev ? { ...prev, access: next } : prev));
            }}
          />
        )}
        {tryGate && !showAsk && !linking && (
          <button
            type="button"
            onClick={() => setAskOpen(true)}
            className="mt-2 rounded text-label font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Can't connect? Ask for access
          </button>
        )}
        {!mustAsk && chosen && !linking && (
          <p className="mt-3 text-label text-foreground">
            On Google's screen choose <span className="break-all font-semibold">{chosen}</span>.
          </p>
        )}
        {linking && (
          <p role="status" className="mt-3 text-label text-muted-foreground">
            Opening Google. Pick your account and allow read-only access.
          </p>
        )}
        {noticeBlock}
        {!testing && !linking && (
          <p className="mt-2 text-label text-muted-foreground">
            Google blocked access?{' '}
            <a className={TEXT_LINK} href={`mailto:${CONTACT_EMAIL}?subject=Gmail%20connection`}>Contact support</a>
          </p>
        )}
        <details className="mt-3 text-label text-muted-foreground">
          <summary className="cursor-pointer rounded font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            What Aspirely reads, and what it never does
          </summary>
          <GmailPromises />
        </details>
      </section>
    );
  }

  const address = status.gmail_address || 'your Gmail account';
  const disconnectButton = (
    <button type="button" onClick={handleDisconnect} disabled={starting} className={QUIET_BTN}>
      Disconnect
    </button>
  );

  if (state === 'needs_reconnect') {
    return (
      <section aria-label="Gmail connection" className={shell}>
        {row(
          'Reconnect Gmail to keep updates coming',
          <>
            <span role="alert" className="text-foreground">
              Aspirely can no longer read {address}. {reconnectReason(status)}
            </span>{' '}
            No new email is read until you reconnect.
          </>,
          <>
            <button type="button" onClick={handleConnect} disabled={linking} className={PRIMARY_BTN}>
              {linking ? 'Opening Google...' : 'Reconnect Gmail'}
            </button>
            {disconnectButton}
          </>,
        )}
        {noticeBlock}
        <GmailActivity
          changes={changes}
          busyId={undoBusyId}
          error={undoError}
          onUndo={handleUndo}
          defaultOpen={!inline}
          className={inline ? 'mt-3' : 'mt-4'}
        />
      </section>
    );
  }

  // Connected: never_synced, syncing, paused or synced.
  const scanned = run?.messages_scanned ?? 0;
  let title = 'Gmail connected';
  let sub: ReactNode;
  let primaryLabel = inline ? 'Check now' : 'Check Gmail now';

  if (busy) {
    title = 'Checking your Gmail';
    sub = <>{address}</>;
  } else if (state === 'paused') {
    title = 'Gmail check paused, more email to read';
    primaryLabel = 'Continue now';
    sub = (
      <>
        {address} · {plural(scanned || (summary?.messages_scanned ?? 0), 'email', 'emails')} read so
        far
      </>
    );
  } else if (state === 'never_synced') {
    sub = <>{address} · Not checked yet</>;
  } else {
    sub = (
      <>
        {address} · Last checked {formatRelative(status.last_synced_at)}
      </>
    );
  }

  const check = (
    <button type="button" onClick={handleSync} disabled={busy}
      className={inline ? cn(QUIET_BTN, 'py-1.5 font-semibold text-foreground') : PRIMARY_BTN}>
      {busy ? 'Checking...' : primaryLabel}
    </button>
  );
  const cadence = autoSync && (autoSync.interval_hours < 1
    ? plural(Math.round(autoSync.interval_hours * 60), 'minute', 'minutes')
    : plural(autoSync.interval_hours, 'hour', 'hours'));
  const summaryLine = !busy && state === 'synced' && summary && !failedRun && (
    <p role="status" className="mt-3 text-label text-foreground">
      <ResultLine summary={summary} tracked={tracked} />
    </p>
  );

  return (
    <section aria-label="Gmail connection" className="space-y-3">
      <div className={shell}>
        {inline ? (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-label">
              {icon}
              <span className="font-semibold">Gmail</span>
              <span className="text-muted-foreground">
                {busy ? 'Checking…' : state === 'paused' ? 'Check paused' : status.last_synced_at
                  ? `Last checked ${formatRelative(status.last_synced_at)}` : 'Not checked yet'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {check}
              <button type="button" aria-label="Gmail settings" aria-expanded={settingsOpen}
                aria-controls={settingsId} className={cn(QUIET_BTN, 'border-transparent py-1.5')}
                onClick={() => setSettingsOpen((open) => !open)}>
                Settings
              </button>
            </div>
          </div>
        ) : row(title, sub, <>{check}{disconnectButton}</>)}

        {busy && (
          <div className="mt-3" role="status" aria-live="polite">
            <div
              role="progressbar"
              aria-label="Checking Gmail"
              className="h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full w-1/3 animate-pulse rounded-full bg-primary" />
            </div>
            <p className="mt-2 text-label text-foreground">
              {scanned > 0
                ? `${plural(scanned, 'email', 'emails')} read so far. ${plural(run?.auto_applied ?? 0, 'status', 'statuses')} updated, ${run?.suggested ?? 0} waiting for your review.`
                : 'Starting the scan. The first check can take a few minutes.'}
            </p>
            <p className="mt-1 text-label text-muted-foreground">
              You can leave this page or close the tab. The check keeps running.
            </p>
          </div>
        )}

        {!busy && state === 'paused' && (
          <p role="status" className="mt-3 text-label text-foreground">
            {autoSync
              ? 'The next automatic check will resume the scan.'
              : 'Progress saved. Choose Continue now to resume the scan.'}
          </p>
        )}

        {!busy && state === 'never_synced' && !failedRun && (
          <p role="status" className="mt-3 text-label text-foreground">
            {tracked === 0 ? (
              <>
                Add an application before checking Gmail.{' '}
                <Link to="/app/jobs/for-you" className={TEXT_LINK}>
                  Find jobs
                </Link>{' '}
                or{' '}
                <Link to="/app/resume/tailor" className={TEXT_LINK}>
                  tailor a resume
                </Link>.
              </>
            ) : (
              <>
                One press reads the last 60 days for replies to{' '}
                {tracked ? `your ${plural(tracked, 'application', 'applications')}` : 'your applications'}.
              </>
            )}
          </p>
        )}

        {failedRun && (
          <p role="alert" className="mt-3 text-label text-destructive">
            {failedRun.error || 'The last check did not finish.'} {failureNextStep(failedRun.error_code)}
          </p>
        )}

        {noticeBlock}

        {statusError && (
          <p role="alert" className="mt-3 text-label text-destructive">
            Couldn't refresh your Gmail connection.{' '}
            <button type="button" className="underline" onClick={() => void loadStatus()}>
              Retry
            </button>
          </p>
        )}

        <div id={settingsId} hidden={inline && !settingsOpen}>
        {inline && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <span className="break-all text-label text-foreground">{address}</span>
            {disconnectButton}
          </div>
        )}
        {summaryLine}
        <ul aria-label="Gmail settings" className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-label text-muted-foreground">
          <li className="flex items-center gap-1.5">
            <ShieldCheck aria-hidden className="h-3.5 w-3.5" /> Read only
          </li>
          {status.auto_sync && (
            <li className="flex items-center gap-1.5">
              <RefreshCw aria-hidden className="h-3.5 w-3.5" />
              {cadence ? `Every ${cadence}` : 'Manual checks'}
            </li>
          )}
          {testing && (
            <li className="flex items-center gap-1.5 font-medium text-foreground">
              <CalendarClock aria-hidden className="h-3.5 w-3.5" />
              {expires ? `Reconnect by ${expires}` : 'Reconnect every 7 days'}
            </li>
          )}
        </ul>

        <details className="mt-2 text-label text-muted-foreground">
          <summary className="cursor-pointer rounded font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {inline ? 'About this connection' : 'What Aspirely reads, and what it never does'}
          </summary>
          <GmailPromises />
          <p className="mt-2">
            Clear matches update automatically. You can review uncertain matches and undo recent changes.
          </p>
        </details>
        </div>

        <GmailActivity
          changes={changes}
          busyId={undoBusyId}
          error={undoError}
          onUndo={handleUndo}
          defaultOpen={!inline}
          className={inline ? 'mt-3' : 'mt-4'}
        />
      </div>

      {showReviewQueue && (
        <GmailReviewLoadError error={suggestionsError} onRetry={() => void loadSuggestions()} />
      )}
      {showReviewQueue && suggestions.length > 0 && (
        <div className="rounded-2xl border border-primary/25 bg-primary/[0.04] p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="overline text-primary">Waiting for your review · {suggestions.length}</p>
            <button
              type="button"
              onClick={() => setShowSuggestions((s) => !s)}
              className="text-caption-sm font-medium text-primary hover:underline"
            >
              {showSuggestions ? 'Hide' : 'Show'}
            </button>
          </div>
          {showSuggestions && (
            <GmailSuggestions
              suggestions={suggestions}
              busyId={busyId}
              onApply={handleApply}
              onDismiss={handleDismiss}
              className="rounded-lg border border-border/70 bg-background/60"
            />
          )}
        </div>
      )}
    </section>
  );
}
