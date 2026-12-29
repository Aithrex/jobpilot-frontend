import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  AlertCircle,
  ArrowUp,
  Check,
  FileText,
  Loader2,
  Radar,
  RefreshCw,
  Rocket,
  SlidersHorizontal,
  WifiOff,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { ApplyConfirmDialog, JOB_FEED_GRID_CLASS, JobCard, JOB_CARD_CLASS } from '@/components/job-search/JobCard';
import { JobFeedPager } from '@/components/job-search/JobFeedPager';
import { useCombinedJobsCtx } from '@/components/job-search/CombinedJobsProvider';
import { ExperienceCountBreakdown } from '@/components/job-search/ExperienceLevelPicker';
import { useJobTitles } from '@/hooks/useJobTitles';
import { timeZoneName, useViewerTimeZone } from '@/lib/viewerTimezone';
import { JOB_FEED_PAGE_SIZE, toJob } from '@/lib/careerJobs';
import { clearImpression, recordFirstPageImpressions } from '@/lib/boardImpressions';
import { JobQuickLook } from '@/components/job-search/JobQuickLook';
import { COMPARE_MAX, CompareTray } from '@/components/job-search/CompareTray';
import { ShortcutsButton, SwipeableCard, useCoarsePointer } from '@/components/job-search/BoardTriage';
import { cn } from '@/lib/utils';
import { DURATION, EASE_ACCELERATE, EASE_STANDARD } from '@/lib/motion';
import type { Job, WorkdayJob } from '@/types/jobs';

// ONE page size, shared with `diversifyByBoard`. When these two disagreed the
// board cap was applied on a different boundary than the one rendered, and a
// cap of 3 showed 6 cards from one employer. Do not re-declare it locally.
const PAGE_SIZE = JOB_FEED_PAGE_SIZE;

/** The board's update cadence, for the live ring. */
const UPDATE_EVERY_S = 30 * 60;

function formatCountdown(s: number): string {
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

/** A ring that fills toward the next update: the "live" timer. */
function UpdateRing({ secondsLeft }: { secondsLeft: number }) {
  const r = 6;
  const c = 2 * Math.PI * r;
  const done = 1 - Math.min(1, Math.max(0, secondsLeft / UPDATE_EVERY_S));
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" className="-rotate-90 shrink-0" aria-hidden>
      <circle cx="8" cy="8" r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth="2.5" />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="hsl(var(--signal))"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c - done * c}
        style={{ transition: 'stroke-dashoffset 1s linear' }}
      />
    </svg>
  );
}

function formatAgo(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.round(m / 60)}h ago`;
}

interface CombinedJobsPanelProps {
  isJobSaved: (jobId: string) => boolean;
  getJobStatus: (jobId: string, applyLink?: string) => string | null;
  saveJob: (job: Job) => void | Promise<unknown>;
  unsaveJob: (jobId: string) => void | Promise<unknown>;
  quickApply: (job: Job, opts?: { skipOpen?: boolean }) => void | Promise<unknown>;
  isApplyConfirmPending?: (jobId: string) => boolean;
  confirmApplied?: (jobId: string, jobHint?: Job) => void | Promise<unknown>;
  dismissApplyConfirm?: (jobId: string) => void;
  applyConfirmJob?: Job | null;
  closeApplyConfirmDialog?: () => void;
  beginApplyWithTailor?: (job: Job) => void | Promise<unknown>;
  markAlreadyApplied?: (job: Job) => void | Promise<unknown>;
  autoApply?: (job: Job) => void | Promise<unknown>;
  autoApplyingId?: string | null;
  onHideJob?: (jobId: string, applyLink?: string) => void;
  showApplyOverlay?: boolean;
}

const SOURCE_LABEL = { workday: 'Workday', careers: 'company career pages', mncs: 'large employers' } as const;

/** The card element for a job id (`data-job-card`). */
function cardEl(id: string): HTMLElement | null {
  const safe = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id.replace(/["\\]/g, '\\$&');
  return document.querySelector<HTMLElement>(`[data-job-card="${safe}"]`);
}

export function CombinedJobsPanel({
  isJobSaved,
  getJobStatus,
  saveJob,
  unsaveJob,
  quickApply,
  isApplyConfirmPending,
  confirmApplied,
  dismissApplyConfirm,
  applyConfirmJob,
  closeApplyConfirmDialog,
  beginApplyWithTailor,
  markAlreadyApplied,
  autoApply,
  autoApplyingId,
  onHideJob,
  showApplyOverlay = true,
}: CombinedJobsPanelProps) {
  const reduceMotion = useReducedMotion();
  // Feed state + view filters live in a provider ABOVE the router outlet, so a
  // running scan (and its 30-min auto-sync) survive navigating between pages.
  const {
    jobs,
    visibleJobs,
    loading,
    preview,
    progress,
    ready,
    resumeSkillCount,
    hasResult,
    canSearch,
    titlesPending,
    lastScanTitles,
    searchQueued,
    country,
    region,
    city,
    remoteOnly,
    lastSyncedAt,
    sync,
    run,
    ensureStarted,
    setCustomizeOpen,
    search,
    recency,
    setRecency,
    seniorityLevels,
    includeUnknown,
    minScore,
    sponsorFilter,
    showApplied,
    setShowApplied,
    sortBy,
    page,
    setPage,
    states,
    showRelated,
    showWeaker,
    setShowWeaker,
    weakerMatchCount,
    isNewJob,
    newOnly,
    unhideJob,
    companies,
    collapseReposts,
    setCollapseReposts,
    repostsFolded,
    repostCounts,
    pendingNewCount,
    applyPending,
    arrivedIds,
    refreshing,
    offline,
    refreshFailing,
    secondsUntilNext,
  } = useCombinedJobsCtx();
  const coarse = useCoarsePointer();
  const rootRef = useRef<HTMLDivElement>(null);
  const [quickId, setQuickId] = useState<string | null>(null);
  const [cursorId, setCursorId] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  /** Marked applied from the keyboard and waiting out its Undo window. */
  const [pendingApplied, setPendingApplied] = useState<Set<string>>(new Set());
  // The store, read without starting hydration - the provider owns that.
  const { reviewTitles, resolveReview } = useJobTitles(false);
  const viewerZone = useViewerTimeZone();
  // A source whose scan failed is SAID, never silently dropped: on 2026-10-22
  // two of the three lists failed to download and the page quietly showed the
  // third, which read as "the jobs got worse".
  const failedSources = (['workday', 'careers', 'mncs'] as const).filter(
    (key) => !!states?.[key] && !states[key].loading && !!states[key].error,
  );
  const incompleteEmployers = failedSources.length === 1 && failedSources[0] === 'mncs'
    ? states.mncs.incompleteEmployers ?? 0 : 0;
  // A string, so the effects below re-run when the CHOICE changes, not when
  // an equal array is rebuilt.
  const seniorityKey = JSON.stringify([seniorityLevels, includeUnknown]);

  // Kick off the very first scan when the tab opens (idempotent; the provider
  // keeps it running afterwards even if you leave the page).
  useEffect(() => {
    ensureStarted();
  }, [ensureStarted]);

  const pageCount = Math.max(1, Math.ceil(visibleJobs.length / PAGE_SIZE));
  useEffect(() => {
    setPage((p) => Math.min(Math.max(1, p), pageCount));
  }, [pageCount, setPage]);
  // Reset to page 1 only when filters change — not on remount (returning from
  // Tailor must keep the page where the opened job lived).
  const filterResetReady = useRef(false);
  useEffect(() => {
    if (!filterResetReady.current) {
      filterResetReady.current = true;
      return;
    }
    setPage(1);
  }, [recency, search, seniorityKey, minScore, sponsorFilter, showApplied, sortBy, showRelated, showWeaker,
    newOnly, companies, collapseReposts, country, region, city, remoteOnly, setPage]);

  // Cards marked applied from the keyboard leave the list at once; the write
  // happens when their Undo window closes.
  const listJobs = useMemo(
    () => (pendingApplied.size ? visibleJobs.filter((j) => !pendingApplied.has(j.job_id)) : visibleJobs),
    [visibleJobs, pendingApplied],
  );
  const pagedJobs = useMemo(
    () => listJobs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [listJobs, page],
  );
  const byId = useMemo(() => new Map(jobs.map((j) => [j.job_id, j])), [jobs]);
  // "New" marks a card only when it tells cards apart. On a first visit of
  // the day every card under Today is new, and a badge plus a glowing ring on
  // all of them repeated what the Today tab already says.
  const everyCardIsNew = useMemo(
    () => listJobs.length > 0 && listJobs.every((j) => isNewJob(j)),
    [listJobs, isNewJob],
  );

  // Once per visit, count the cards on the first page the user is shown.
  // A card seen on several visits with no action moves down its band next
  // time (`lib/boardImpressions`). Cards already acted on are cleared instead.
  useEffect(() => {
    if (!hasResult || page !== 1 || !pagedJobs.length) return;
    const linkOf = new Map(pagedJobs.map((j) => [j.job_id, j.apply_link]));
    recordFirstPageImpressions(pagedJobs.map((j) => j.job_id), {
      acted: (id) => !!getJobStatus(id, linkOf.get(id)),
    });
  }, [hasResult, page, pagedJobs, getJobStatus]);

  /** Any action on a card means it was not passed over. */
  const acted = <T,>(job: WorkdayJob, fn: () => T): T => {
    clearImpression(job.job_id);
    return fn();
  };

  // Jobs is opened every day, so cards get the daily-surface budget only: a
  // 200ms opacity fade in and a 120ms fade out. No rise, no scale and no
  // stagger (the old first-load entrance took over half a second to settle).
  // Instant under prefers-reduced-motion.
  const cardMotion = reduceMotion
    ? { initial: false as const, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0 } }
    : {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0, transition: { duration: DURATION.fast, ease: EASE_ACCELERATE } },
        transition: { duration: DURATION.base, ease: EASE_STANDARD },
      };

  // -- Triage: quick look, keyboard, swipe, compare --
  const listIndexOf = useCallback((id: string | null) =>
    (id ? listJobs.findIndex((j) => j.job_id === id) : -1), [listJobs]);
  const quickIndex = listIndexOf(quickId);
  const quickJob = quickIndex >= 0 ? listJobs[quickIndex] : null;

  /** Move the cursor (and an open quick look) to list position `i`. */
  const moveTo = useCallback((i: number) => {
    const next = listJobs[Math.max(0, Math.min(listJobs.length - 1, i))];
    if (!next) return;
    const nextPage = Math.floor(listJobs.indexOf(next) / PAGE_SIZE) + 1;
    if (nextPage !== page) setPage(nextPage);
    setCursorId(next.job_id);
    if (quickId) setQuickId(next.job_id);
    window.requestAnimationFrame(() => {
      const el = cardEl(next.job_id);
      el?.scrollIntoView({ block: 'nearest' });
      if (!quickId) el?.focus({ preventScroll: true });
    });
  }, [listJobs, page, setPage, quickId]);

  const saveWithUndo = useCallback((job: WorkdayJob) => {
    clearImpression(job.job_id);
    if (isJobSaved(job.job_id)) {
      void unsaveJob(job.job_id);
      toast('Removed from saved', {
        action: { label: 'Undo', onClick: () => void saveJob(toJob(job, 'career portal')) },
      });
      return;
    }
    void saveJob(toJob(job, 'career portal'));
    toast.success('Saved', {
      description: `${job.title} at ${job.company}`,
      action: { label: 'Undo', onClick: () => void unsaveJob(job.job_id) },
    });
  }, [isJobSaved, saveJob, unsaveJob]);

  const hideWithUndo = useCallback((job: WorkdayJob) => {
    if (!onHideJob) return;
    clearImpression(job.job_id);
    const i = listIndexOf(job.job_id);
    const after = listJobs[i + 1] ?? listJobs[i - 1];
    onHideJob(job.job_id, job.apply_link);
    if (quickId === job.job_id) setQuickId(after?.job_id ?? null);
    if (cursorId === job.job_id) setCursorId(after?.job_id ?? null);
    toast('Hidden from For you', {
      description: `${job.title} at ${job.company}`,
      action: { label: 'Undo', onClick: () => unhideJob(job.job_id, job.apply_link) },
    });
  }, [onHideJob, listIndexOf, listJobs, quickId, cursorId, unhideJob]);

  const appliedWithUndo = useCallback((job: WorkdayJob) => {
    if (!markAlreadyApplied) return;
    clearImpression(job.job_id);
    const i = listIndexOf(job.job_id);
    const after = listJobs[i + 1] ?? listJobs[i - 1];
    let undone = false;
    let committed = false;
    const release = () => setPendingApplied((prev) => {
      const next = new Set(prev);
      next.delete(job.job_id);
      return next;
    });
    const commit = () => {
      if (undone || committed) return;
      committed = true;
      void Promise.resolve(markAlreadyApplied(toJob(job, 'career portal'))).finally(release);
    };
    setPendingApplied((prev) => new Set(prev).add(job.job_id));
    if (quickId === job.job_id) setQuickId(after?.job_id ?? null);
    if (cursorId === job.job_id) setCursorId(after?.job_id ?? null);
    toast('Marking as applied', {
      description: `${job.title} at ${job.company}. It moves to Applied in 5 seconds.`,
      duration: 5000,
      action: {
        label: 'Undo',
        onClick: () => {
          undone = true;
          release();
        },
      },
      onAutoClose: commit,
      onDismiss: commit,
    });
  }, [markAlreadyApplied, listIndexOf, listJobs, quickId, cursorId]);

  const toggleCompare = useCallback((job: WorkdayJob) => {
    setCompareIds((prev) => {
      if (prev.includes(job.job_id)) return prev.filter((id) => id !== job.job_id);
      if (prev.length >= COMPARE_MAX) {
        toast(`Compare holds ${COMPARE_MAX} jobs`, { description: 'Remove one from the tray first.' });
        return prev;
      }
      return [...prev, job.job_id];
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      // Only while For you is on screen (the panel stays mounted under Saved/Applied).
      if (!rootRef.current || rootRef.current.offsetParent === null) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="menu"]')) return;
      // Another dialog (apply choice, compare, AI tools) owns the keyboard.
      if (document.querySelector('[role="alertdialog"], [role="dialog"]:not([data-testid="job-quick-look"])')) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const target = quickJob ?? (cursorId ? listJobs[listIndexOf(cursorId)] : undefined);
      const at = quickId ? quickIndex : listIndexOf(cursorId);
      switch (key) {
        case 'j':
          e.preventDefault();
          moveTo(at < 0 ? (page - 1) * PAGE_SIZE : at + 1);
          break;
        case 'k':
          e.preventDefault();
          moveTo(at < 0 ? (page - 1) * PAGE_SIZE : at - 1);
          break;
        case 'o':
          if (target) {
            e.preventDefault();
            setQuickId(target.job_id);
          }
          break;
        case 's':
          if (target) { e.preventDefault(); saveWithUndo(target); }
          break;
        case 'x':
          if (target) { e.preventDefault(); hideWithUndo(target); }
          break;
        case 'a':
          if (target) { e.preventDefault(); appliedWithUndo(target); }
          break;
        case 'c':
          if (target) { e.preventDefault(); toggleCompare(target); }
          break;
        case '?':
          e.preventDefault();
          setShortcutsOpen((v) => !v);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickJob, quickId, quickIndex, cursorId, listJobs, listIndexOf, moveTo, page, saveWithUndo,
    hideWithUndo, appliedWithUndo, toggleCompare]);

  const compareJobs = useMemo(
    () => compareIds.map((id) => byId.get(id)).filter(Boolean).map((j) => toJob(j as WorkdayJob, 'career portal')),
    [compareIds, byId],
  );

  // New roles from a background refresh wait in a pill instead of moving the
  // list. Someone already at the top of the list just gets them, scanned in.
  const showPending = useCallback(() => {
    applyPending?.();
    rootRef.current?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  }, [applyPending, reduceMotion]);
  useEffect(() => {
    if (!pendingNewCount) return;
    const top = rootRef.current?.getBoundingClientRect().top ?? 0;
    if (top > -120 && !quickId) applyPending?.();
  }, [pendingNewCount, applyPending, quickId]);
  // "Check now" is calm: one press a minute; the board refreshes itself anyway.
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!checkedAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, [checkedAt]);
  const coolingDown = !!checkedAt && now - checkedAt < 60_000;
  const checkNow = () => {
    if (coolingDown) return;
    setCheckedAt(Date.now());
    setNow(Date.now());
    sync(false);
  };

  const renderJob = (job: WorkdayJob, index = 0) => (
    <motion.div
      key={job.job_id}
      layout={reduceMotion ? false : 'position'}
      {...cardMotion}
      className="flex h-full flex-col gap-1.5"
    >
      <SwipeableCard
        enabled={coarse}
        onSwipeRight={() => saveWithUndo(job)}
        onSwipeLeft={() => hideWithUndo(job)}
      >
      <JobCard
        job={toJob(job, 'career portal')}
        saved={isJobSaved(job.job_id)}
        jobStatus={getJobStatus(job.job_id, job.apply_link)}
        isNew={!everyCardIsNew && isNewJob(job)}
        sweep={!!arrivedIds?.has(job.job_id) || (!everyCardIsNew && isNewJob(job))}
        sweepDelayMs={Math.min(index, 8) * 90}
        showVisaUnknown={sponsorFilter !== 'all'}
        onOpen={() => {
          setCursorId(job.job_id);
          setQuickId(job.job_id);
        }}
        isCursor={cursorId === job.job_id}
        compareSelected={compareIds.includes(job.job_id)}
        onToggleCompare={() => toggleCompare(job)}
        repostCount={repostCounts.get(job.job_id) ?? 0}
        sponsorshipRefused={job.sponsorship === 'refused' ? (job.sponsor_note || true) : undefined}
        onSave={() => acted(job, () => saveJob(toJob(job, 'career portal')))}
        onUnsave={() => unsaveJob(job.job_id)}
        onQuickApply={(opts) => acted(job, () => quickApply(toJob(job, 'career portal'), opts))}
        applyConfirmPending={isApplyConfirmPending?.(job.job_id)}
        applyConfirmModalJobId={showApplyOverlay ? applyConfirmJob?.job_id : undefined}
        onConfirmApplied={confirmApplied ? () => void confirmApplied(job.job_id, toJob(job, 'career portal')) : undefined}
        onConfirmNotYet={dismissApplyConfirm ? () => dismissApplyConfirm(job.job_id) : undefined}
        onApplyWithTailor={beginApplyWithTailor
          ? () => acted(job, () => beginApplyWithTailor(toJob(job, 'career portal')))
          : undefined}
        onAlreadyApplied={markAlreadyApplied
          ? () => acted(job, () => markAlreadyApplied(toJob(job, 'career portal')))
          : undefined}
        onAutoApply={autoApply ? () => acted(job, () => autoApply(toJob(job, 'career portal'))) : undefined}
        autoApplying={autoApplyingId === job.job_id}
        onHide={onHideJob ? () => hideWithUndo(job) : undefined}
      />
      </SwipeableCard>
    </motion.div>
  );

  const roleCount = listJobs.length;

  return (
    <div className="space-y-5" ref={rootRef}>
      {/* One line says what is on the board and how fresh it is. The date
          window, sort and filters all live in the chrome above; the notes
          about what was folded away sit under the list, where a seeker looks
          once the visible roles run out. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="min-w-[14rem] flex-1" aria-live="polite">
          {loading ? (
            <p className="text-sm text-muted-foreground">
              {preview && roleCount > 0
                ? 'Showing early matches while we check more employers.'
                : progress.total > 0
                  ? `Checking ${progress.done} of ${progress.total} employer sites. ${roleCount} roles so far.`
                  : 'Searching employer sites...'}
            </p>
          ) : hasResult && roleCount > 0 ? (
            <ExperienceCountBreakdown emphasis className="text-sm" />
          ) : null}
          {searchQueued ? (
            <p className="text-xs font-medium text-muted-foreground">Your full search is queued.</p>
          ) : titlesPending && (
            <p className="text-xs font-medium text-warning">
              {roleCount > 0 && lastScanTitles?.length ? (
                <span className="break-words" title={lastScanTitles.join(', ')}>
                  Showing results for {lastScanTitles[0]}{lastScanTitles.length > 1 ? ` and ${lastScanTitles.length - 1} more` : ''}.{' '}
                </span>
              ) : null}
              Press Search to use your edited titles.
            </p>
          )}
        </div>
        {loading && (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden />
        )}
        {!loading && lastSyncedAt && (
          <p
            className="flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-card py-0.5 pl-2.5 pr-0.5 text-xs text-muted-foreground shadow-soft"
            title={`Your board updates itself every 30 minutes, even while you are away. Days are counted in ${timeZoneName(viewerZone)}.`}
            data-testid="jobs-live"
          >
            {offline ? (
              <span className="inline-flex items-center gap-1 text-warning" data-testid="jobs-offline">
                <WifiOff className="h-3.5 w-3.5" aria-hidden /> Offline · list from {formatAgo(lastSyncedAt)}
              </span>
            ) : refreshFailing ? (
              <span className="inline-flex items-center gap-1" data-testid="jobs-refresh-failing">
                <AlertCircle className="h-3.5 w-3.5 text-warning" aria-hidden /> Couldn't check for new roles. Trying again soon.
              </span>
            ) : refreshing ? (
              <span className="inline-flex items-center gap-1.5" data-testid="jobs-updating">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-signal" aria-hidden /> Looking for new roles
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden>
                  <span className="absolute inline-flex h-full w-full rounded-full bg-signal opacity-60 motion-safe:animate-ping" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-signal" />
                </span>
                <span data-testid="jobs-updated">Updated {formatAgo(lastSyncedAt)}</span>
                {secondsUntilNext != null && (
                  <span className="inline-flex items-center gap-1 tabular-nums" data-testid="jobs-next">
                    <span aria-hidden>·</span>
                    <UpdateRing secondsLeft={secondsUntilNext} />
                    <span>Next in {formatCountdown(secondsUntilNext)}</span>
                  </span>
                )}
              </span>
            )}
            <button
              type="button"
              onClick={checkNow}
              disabled={coolingDown || offline || refreshing}
              aria-label={coolingDown ? 'Checked just now' : 'Check for new roles now'}
              title={coolingDown ? 'Checked just now. The list also checks every 30 minutes.' : 'Check for new roles now'}
              className="press hit-target grid h-7 w-7 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
            >
              {coolingDown && !refreshing ? (
                <Check className="h-3.5 w-3.5 text-signal" aria-hidden />
              ) : (
                <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} aria-hidden />
              )}
            </button>
          </p>
        )}
        {hasResult && <ShortcutsButton open={shortcutsOpen} onOpenChange={setShortcutsOpen} />}
      </div>
      {pendingNewCount > 0 && (
        // Fixed, not sticky: the shell's <main> clips overflow-x, which makes
        // it the sticky container, and it never scrolls itself.
        <div className="pointer-events-none fixed inset-x-0 top-[5.25rem] z-40 flex justify-center px-4">
          <button
            type="button"
            onClick={showPending}
            className="new-roles-pill press pointer-events-auto inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-pop transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            data-testid="new-roles-pill"
          >
            <ArrowUp className="h-4 w-4" aria-hidden />
            {pendingNewCount === 1 ? '1 new role' : `${pendingNewCount} new roles`}
          </button>
        </div>
      )}
      {loading && (
        <Progress
          value={progress.total ? (progress.done / progress.total) * 100 : 8}
          className="h-1.5"
        />
      )}

      {reviewTitles.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-xs text-foreground"
          role="status"
          data-testid="jobs-title-review"
        >
          <FileText className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
          <span className="min-w-[14rem] flex-1">
            {reviewTitles.length === 1 ? 'This job title is' : 'These job titles are'} not from your
            current resume: <span className="font-medium text-foreground">{reviewTitles.join(', ')}</span>.
            {' '}They still shape your matches.
          </span>
          <Button type="button" size="sm" className="hit-target h-8 text-xs" onClick={() => resolveReview(true)}>
            Use resume titles
          </Button>
          <Button type="button" size="sm" variant="outline" className="hit-target h-8 text-xs" onClick={() => resolveReview(false)}>
            Keep my titles
          </Button>
        </div>
      )}

      {!loading && failedSources.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-xs text-foreground"
          role="status"
          data-testid="jobs-source-failed"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1">
            {incompleteEmployers > 0
              ? `We couldn't finish checking ${incompleteEmployers} large ${incompleteEmployers === 1 ? 'employer' : 'employers'}.`
              : `We couldn't load all jobs from ${failedSources.map((k) => SOURCE_LABEL[k]).join(', ')}.`}
          </span>
          <Button type="button" size="sm" variant="outline" className="hit-target h-8 text-xs"
            disabled={refreshing || offline || searchQueued || !canSearch}
            onClick={() => void run(true, undefined, 'retry')}>
            Try again
          </Button>
        </div>
      )}

      {resumeSkillCount === 0 && hasResult && (
        <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-xs text-foreground">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
          <span>
            We have not read a resume on this account, so match scores are unavailable. Upload your
            resume in the Tailor tab, then sync again.
          </span>
        </div>
      )}

      {/* ── Loading skeleton (nothing merged yet) ── */}
      {loading && jobs.length === 0 && (
        <div className={JOB_FEED_GRID_CLASS} aria-hidden>
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className={cn('space-y-3 p-4', JOB_CARD_CLASS)}>
              <div className="flex items-start gap-2.5">
                <Skeleton className="h-9 w-9 shrink-0 rounded-lg" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3 w-1/2" />
                  <Skeleton className="h-4 w-5/6" />
                </div>
                <Skeleton className="h-12 w-12 shrink-0 rounded-full" />
              </div>
              <Skeleton className="h-3 w-2/3" />
              <Skeleton className="h-10 w-full rounded-md" />
            </div>
          ))}
        </div>
      )}

      {/* ── Results ── */}
      {listJobs.length > 0 && (
        <>
          <div className={JOB_FEED_GRID_CLASS}>
            <AnimatePresence initial={false} mode="popLayout">
              {pagedJobs.map((j, i) => renderJob(j, i))}
            </AnimatePresence>
          </div>

          {pageCount > 1 && (
            <div className="space-y-2">
              <p className="text-center text-xs tabular-nums text-muted-foreground">
                Showing {(page - 1) * PAGE_SIZE + 1}-{Math.min(page * PAGE_SIZE, roleCount)} of {roleCount} matching roles
              </p>
              <JobFeedPager page={page} pageCount={pageCount} onPageChange={setPage} />
            </div>
          )}
        </>
      )}

      {/* What was folded away, said where the list ends. */}
      {(weakerMatchCount > 0 || hasResult) && (
        <div className="space-y-1 border-t border-border/50 pt-4 text-center">
          {weakerMatchCount > 0 && (
            <p className="text-xs text-muted-foreground" data-testid="jobs-weaker-matches">
              {showWeaker
                ? `Showing ${weakerMatchCount} weaker ${weakerMatchCount === 1 ? 'match' : 'matches'}.`
                : `${weakerMatchCount} weaker ${weakerMatchCount === 1 ? 'match' : 'matches'} hidden.`}{' '}
              <button
                type="button"
                className="hit-target rounded-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-pressed={showWeaker}
                onClick={() => setShowWeaker(!showWeaker)}
              >
                {showWeaker ? 'Hide them' : 'Show them'}
              </button>
            </p>
          )}
          {hasResult && (repostsFolded > 0 || !collapseReposts) && (
            <p className="text-xs text-muted-foreground" data-testid="jobs-reposts-folded">
              {collapseReposts
                ? `${repostsFolded} likely ${repostsFolded === 1 ? 'repost' : 'reposts'} grouped with a matching listing.`
                : 'Showing every copy of reposted roles.'}{' '}
              <button
                type="button"
                className="hit-target rounded-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-pressed={!collapseReposts}
                onClick={() => setCollapseReposts(!collapseReposts)}
              >
                {collapseReposts ? 'Show every copy' : 'Fold them'}
              </button>
            </p>
          )}
          {hasResult && (
            <p className="text-xs text-muted-foreground" data-testid="jobs-applied-hidden">
              {showApplied
                ? 'Roles you applied to are listed last.'
                : 'Roles you already applied to are not shown here.'}{' '}
              <button
                type="button"
                className="hit-target rounded-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-pressed={showApplied}
                onClick={() => setShowApplied(!showApplied)}
              >
                {showApplied ? 'Hide applied roles' : 'Show applied roles'}
              </button>
            </p>
          )}
        </div>
      )}

      {/* ── Empty state ── */}
      {!loading && hasResult && listJobs.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border bg-card/50 p-10 text-center text-sm text-muted-foreground">
          <Radar className="mx-auto mb-3 h-8 w-8" aria-hidden />
          <p className="font-medium text-foreground">No roles match these filters in this window.</p>
          <p className="mx-auto mt-1 max-w-prose text-xs">
            {recency !== '30d'
              ? 'Try a wider date window, or loosen a filter in the search bar above.'
              : 'Loosen a filter in the search bar above, or add another job title.'}
          </p>
          {/* Never a dead end: the widening move, plus the way into the
              filters that produced the empty list. */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {recency !== '30d' && (
              <Button size="sm" className="h-10" onClick={() => setRecency('30d')}>
                Widen to 30 days
              </Button>
            )}
            <Button variant="outline" size="sm" className="h-10 gap-1.5" onClick={() => setCustomizeOpen(true)}>
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden /> Change search and filters
            </Button>
          </div>
        </div>
      )}

      {/* ── First-load invitation ── */}
      {!hasResult && !loading && (
        <div className="mesh-accent rounded-2xl border border-dashed border-primary/30 py-14 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary">
            <Radar className="h-5 w-5" aria-hidden />
          </div>
          <p className="text-sm font-medium text-foreground">Tell us what you are looking for</p>
          <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
            Add the job titles you want in the search bar above, then press Search.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-10 gap-1.5 rounded-lg font-semibold hover:border-primary/40 hover:bg-primary/10 hover:text-primary [&_svg]:h-3.5 [&_svg]:w-3.5"
              onClick={() => setCustomizeOpen(true)}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden /> Set up my search
            </Button>
            <Button
              size="sm"
              className="h-10 gap-1.5"
              onClick={() => sync(false)}
              disabled={!ready || !canSearch}
            >
              <Rocket className="h-3.5 w-3.5" aria-hidden /> Find my jobs
            </Button>
          </div>
          {ready && !canSearch && (
            <p className="mx-auto mt-3 flex max-w-md items-center justify-center gap-1.5 px-4 text-caption-sm font-medium text-warning">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              Add at least one job title or upload a resume to start your search.
            </p>
          )}
        </div>
      )}
      <JobQuickLook
        job={quickJob ? toJob(quickJob, 'career portal') : null}
        onClose={() => {
          const id = quickId;
          setQuickId(null);
          // Back to the card the panel was showing, so the list keeps its place.
          window.requestAnimationFrame(() => {
            if (id) cardEl(id)?.focus({ preventScroll: true });
          });
        }}
        index={Math.max(0, quickIndex)}
        total={listJobs.length}
        onPrev={quickIndex > 0 ? () => moveTo(quickIndex - 1) : undefined}
        onNext={quickIndex >= 0 && quickIndex < listJobs.length - 1 ? () => moveTo(quickIndex + 1) : undefined}
        saved={quickJob ? isJobSaved(quickJob.job_id) : false}
        onSave={() => { if (quickJob) saveWithUndo(quickJob); }}
        onUnsave={() => { if (quickJob) saveWithUndo(quickJob); }}
        onApply={() => {
          if (!quickJob) return;
          clearImpression(quickJob.job_id);
          void quickApply(toJob(quickJob, 'career portal'));
        }}
        onHide={onHideJob ? () => { if (quickJob) hideWithUndo(quickJob); } : undefined}
      />
      <CompareTray
        jobs={compareJobs}
        onRemove={(id) => setCompareIds((prev) => prev.filter((x) => x !== id))}
        onClear={() => setCompareIds([])}
      />
      {showApplyOverlay && (
        <ApplyConfirmDialog
          job={applyConfirmJob ?? null}
          onApplied={() => {
            if (applyConfirmJob && confirmApplied) {
              void confirmApplied(applyConfirmJob.job_id, applyConfirmJob);
            }
          }}
          onNotYet={() => {
            if (applyConfirmJob && dismissApplyConfirm) dismissApplyConfirm(applyConfirmJob.job_id);
          }}
          onDismiss={() => closeApplyConfirmDialog?.()}
        />
      )}
    </div>
  );
}
