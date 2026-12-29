import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useJobTitles } from '@/hooks/useJobTitles';
import { apiService } from '@/lib/api';
import { currentAccountKey, ownedByAnotherAccount } from '@/lib/accountKey';
import { mergeJobs } from '@/lib/careerJobs';
import { mergePolicies } from '@/lib/employerPolicy';
import type { PolicyBlock } from '@/types/employerPolicy';
import type { BoardSnapshot, WorkdayJob, WorkdayJobsParams, WorkdayJobsResult } from '@/types/jobs';
import type { SyncOutcome, SyncReason } from '@/hooks/useAutoSync';

/**
 * Combined Job feed scan (Workday + career pages + MNC).
 *
 * Title chips (from resume analysis / user edits) classify into role families
 * on the server. Sync returns the whole family for those titles, and drops
 * off-family rows (e.g. Systems Engineer when chips are Software Engineer).
 * See docs/job-feed-title-filtering.md.
 */

type SourceKey = 'workday' | 'careers' | 'mncs';
type BoardRunReason = SyncReason | 'retry';

interface SourceState {
  loading: boolean;
  tenantsDone: number;
  tenantsTotal: number;
  withResults: number;
  cacheHit: boolean;
  incompleteEmployers?: number;
  error: string | null;
}

const SOURCE_LABELS: Record<SourceKey, string> = {
  workday: 'Enterprise (Workday)',
  careers: 'Startups & scale-ups',
  mncs: 'MNCs · Big Tech',
};

const EMPTY_STATE: SourceState = {
  loading: false,
  tenantsDone: 0,
  tenantsTotal: 0,
  withResults: 0,
  cacheHit: false,
  error: null,
};

const INIT_SOURCES: Record<SourceKey, WorkdayJob[]> = { workday: [], careers: [], mncs: [] };
const INIT_POLICIES: Record<SourceKey, PolicyBlock | null> = { workday: null, careers: null, mncs: null };
const INIT_STATES: Record<SourceKey, SourceState> = {
  workday: { ...EMPTY_STATE },
  careers: { ...EMPTY_STATE },
  mncs: { ...EMPTY_STATE },
};

// ── Saved scan params (dedicated versioned key) ─────────────────────────────
// The combined feed persists its location/remote scan params per browser so
// reopening the tab restores the setup instantly. TITLES are NOT stored here:
// they live in the shared `useJobTitles` store (which writes them through to
// the same key), so Careers and Opportunities always search the same set.
const COMBINED_PREFS_KEY = 'combined_jobs_prefs_v1';

export interface CombinedJobsPrefs {
  titles?: string[];
  location?: string;
  remoteOnly?: boolean;
  /** Server-side US country facet. Defaults to true when unset. */
  usOnly?: boolean;
  /** US-only narrowing: selected state name / "Remote" / "" for anywhere. */
  usState?: string;
  /** US-only narrowing: optional city. */
  city?: string;
  /** Where to work: ISO country code or "ANY" (src/lib/places.ts). */
  country?: string;
  /** A state, province or region of `country`. */
  region?: string;
  /** `accountKey.currentAccountKey()` of the account that saved it. */
  owner?: string;
}

/** The saved scan scope - unless another account saved it on this browser,
 *  in which case it is not this seeker's and reads as nothing saved. */
export function loadCombinedPrefs(): CombinedJobsPrefs {
  try {
    const raw = window.localStorage.getItem(COMBINED_PREFS_KEY);
    const prefs = raw ? (JSON.parse(raw) as CombinedJobsPrefs) : {};
    return ownedByAnotherAccount(prefs.owner) ? {} : prefs;
  } catch {
    return {};
  }
}

/** Merges into the stored object so the shared title set is never dropped. */
export function saveCombinedPrefs(prefs: CombinedJobsPrefs): void {
  try {
    const prev = loadCombinedPrefs();
    window.localStorage.setItem(
      COMBINED_PREFS_KEY,
      JSON.stringify({ ...prev, ...prefs, owner: currentAccountKey() || prev.owner }),
    );
  } catch {
    /* storage full/unavailable - non-fatal */
  }
}

/** Match board_snapshot.signature. The crawl uses the first few titles. */
function sameTitles(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((t, i) => t.trim().toLowerCase() === b[i].trim().toLowerCase());
}

type ScanOptions = { location?: string; remoteOnly?: boolean; usOnly?: boolean };
type SnapshotKind = 'fresh' | 'partial' | 'shown' | 'preview' | 'none';
function snapshotProgress() {
  return {
    jobs: {} as Partial<Record<SourceKey, WorkdayJob[]>>,
    finished: new Set<SourceKey>(),
    closed: false,
  };
}

type SnapshotProgress = ReturnType<typeof snapshotProgress>;

function coverageError(data: WorkdayJobsResult): string | null {
  if (data.errors?.length || (data.diagnostics?.task_errors ?? 0) > 0 || data.tenants_done < data.tenants_total) {
    return 'Some employers could not be checked.';
  }
  return null;
}

function boardParams(titles: string[], opts?: ScanOptions): WorkdayJobsParams {
  return {
    titles,
    location: opts?.location ?? '',
    remote_only: opts?.remoteOnly ?? false,
    us_only: opts?.usOnly ?? true,
    board: 'for_you',
  };
}

export interface CombinedJobsController {
  /** Deduped, ranked merge of all three catalogs (updates live while scanning). */
  jobs: WorkdayJob[];
  /** True while ANY of the three scans is in flight. */
  loading: boolean;
  /** Per-catalog progress (for the source-chip readout). */
  states: Record<SourceKey, SourceState>;
  sourceLabels: Record<SourceKey, string>;
  /** Aggregate scan progress across all three. */
  progress: { done: number; total: number };
  /** Whether resume titles have hydrated (search seed is ready). */
  ready: boolean;
  /** 0 = no parsed resume on this account (scores unavailable). */
  resumeSkillCount: number | null;
  /** Whether any scan has completed at least once. */
  hasResult: boolean;
  /** Initial matches are available while the complete search is in progress. */
  preview: boolean;
  /** Role titles currently driving all three scans (user-editable). Shared
   *  with the Career-portal panels via the `useJobTitles` store. */
  titles: string[];
  setTitles: (next: string[] | ((prev: string[]) => string[])) => void;
  /** Original resume-derived titles - the ChipsInput Reset target. */
  resumeTitles: string[];
  /** LLM title synthesizer - merges suggestions into the current set (cap 40). */
  smartSuggestTitles: () => Promise<void>;
  suggestingTitles: boolean;
  /** False when there are no titles - run() would be a meaningless scan. */
  canSearch: boolean;
  /** Snapshot of the titles the most recent scan actually used. */
  lastScanTitles: string[] | null;
  /** True when results exist but the title set changed since that scan. */
  titlesPending: boolean;
  /**
   * The direct-employer policy the server applied across the three scans,
   * with its exclusion counts summed. Null on an older backend.
   */
  policy: PolicyBlock | null;
  /** Epoch ms the board on screen was BUILT (by the server's refresh or by a
   *  scan), or null before any. Drives "Updated N min ago". */
  builtAt: number | null;
  /**
   * ISO UTC end of this user's previous visit, from the stored board, or null
   * when unknown (first visit, older backend, no snapshot read yet). The first
   * value this session receives is kept for the whole session, so "New since
   * your last visit" does not shrink under the user at a 30-minute refresh.
   */
  seenThrough: string | null;
  /**
   * Bring the board up to date. Reads the server's stored board first
   * (`/jobs/board/snapshot`): a fresh one is the answer and nothing scans; a
   * stale one is shown at once while the three scans replace it. A forced
   * manual sync (Sync now) always scans. `force` bypasses the server cache.
   */
  run: (
    force: boolean,
    opts?: ScanOptions,
    reason?: BoardRunReason,
  ) => Promise<SyncOutcome>;
  /** Read the next search while an earlier full scan finishes. */
  prepareSearch: (opts?: ScanOptions) => void;
  /**
   * A background refresh found roles that are not on screen. They wait here
   * instead of reshuffling the list under the reader; `applyPending` shows
   * them. Null when nothing is waiting.
   */
  pendingNewCount: number;
  applyPending: () => void;
  /** Roles that just arrived from `applyPending`, for a one-time highlight. */
  arrivedIds: ReadonlySet<string>;
  /** A quiet background refresh is running (the list is not changing). */
  refreshing: boolean;
}

/**
 * Combined career-portal feed: fans out the Workday, career-pages and MNC
 * scans in parallel, streams each catalog's partials, and merges them into one
 * deduped, ranked list. The same free engine backs all three, so this is the
 * "everything, in one feed" view (vs. the per-catalog CareerPortals tab).
 */
export function useCombinedJobs(enabled = true): CombinedJobsController {
  const [sources, setSources] = useState<Record<SourceKey, WorkdayJob[]>>(INIT_SOURCES);
  const [states, setStates] = useState<Record<SourceKey, SourceState>>(INIT_STATES);
  const [policies, setPolicies] = useState<Record<SourceKey, PolicyBlock | null>>(INIT_POLICIES);
  const [lastScanTitles, setLastScanTitles] = useState<string[] | null>(null);
  const [resumeSkillCount, setResumeSkillCount] = useState<number | null>(null);
  const [hasResult, setHasResult] = useState(false);
  const [preview, setPreview] = useState(false);
  const [builtAt, setBuiltAt] = useState<number | null>(null);
  const [seenThrough, setSeenThrough] = useState<string | null>(null);

  // The search seed is SHARED with the Career-portal panels: one hydration
  // (resume seed + thin-resume synth), one saved set, one cap. Passing
  // `enabled` keeps it lazy, so no resume fetch or LLM call fires for a user
  // who never opens Jobs.
  const {
    titles,
    setTitles,
    resumeTitles,
    ready,
    smartSuggestTitles,
    suggesting: suggestingTitles,
  } = useJobTitles(enabled);

  const titlesRef = useRef<string[]>([]);
  titlesRef.current = titles;

  // A background refresh is STAGED: it fills these instead of the list on
  // screen, and only roles that are new to the reader are offered.
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;
  const hasResultRef = useRef(false);
  const stagingRef = useRef(false);
  const stagedRef = useRef<Record<SourceKey, WorkdayJob[]> | null>(null);
  const stagedBuiltRef = useRef<number | null>(null);
  const [pendingNewIds, setPendingNewIds] = useState<string[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [searching, setSearching] = useState(false);
  const runningRef = useRef(false);
  const scannedRef = useRef<string[] | null>(null);
  const requestId = useRef(0);
  const queuedRef = useRef<{
    key: string;
    progress: SnapshotProgress;
    read: Promise<SnapshotKind>;
  } | null>(null);
  const [arrivedIds, setArrivedIds] = useState<ReadonlySet<string>>(() => new Set());

  const applyResult = useCallback((key: SourceKey, data: WorkdayJobsResult, provisional = false) => {
    // A preview arriving during a scan must not reset progress or errors.
    if (!provisional) setStates((s) => ({
      ...s,
      [key]: {
        loading: false,
        tenantsDone: data.tenants_done ?? 0,
        tenantsTotal: data.tenants_total ?? 0,
        withResults: data.tenants_with_results ?? 0,
        cacheHit: !!data.cache_hit,
        incompleteEmployers: data.diagnostics?.task_errors,
        error: coverageError(data),
      },
    }));
    if (stagingRef.current && stagedRef.current) {
      stagedRef.current = { ...stagedRef.current, [key]: data.jobs };
      return;
    }
    setSources((s) => ({ ...s, [key]: data.jobs }));
    setPolicies((p) => ({ ...p, [key]: data.policy ?? null }));
    if (data.resume_skill_count != null) setResumeSkillCount(data.resume_skill_count);
    setHasResult(true);
  }, []);

  const runOne = useCallback(
    async (
      key: SourceKey,
      fn: typeof apiService.searchWorkdayJobs,
      params: WorkdayJobsParams,
      progress: SnapshotProgress,
      isCurrent: () => boolean,
    ) => {
      // A staged refresh updates the cards quietly but still reports failures.
      const quiet = stagingRef.current;
      if (!quiet) setStates((s) => ({ ...s, [key]: { ...EMPTY_STATE, loading: true } }));
      const onPartial = (partial: WorkdayJobsResult) => {
        if (!isCurrent() || progress.closed || progress.finished.has(key)) return;
        const keepPreview = !!progress.jobs[key];
        // An incomplete scan may lack scores or disappear on failure. Keep
        // that source's preview until its final, scored answer arrives.
        if (partial?.jobs?.length && !keepPreview && !quiet) {
          setSources((s) => ({ ...s, [key]: partial.jobs }));
        }
        if (partial?.policy && !keepPreview && !quiet) setPolicies((p) => ({ ...p, [key]: partial.policy ?? null }));
        if (quiet) return;
        setStates((s) => ({
          ...s,
          [key]: {
            ...s[key],
            loading: true,
            tenantsDone: partial.progress?.tenants_done ?? s[key].tenantsDone,
            tenantsTotal: partial.progress?.tenants_total ?? s[key].tenantsTotal,
          },
        }));
      };
      let resp;
      try {
        resp = await fn(params, onPartial);
      } catch {
        resp = undefined;
      }
      if (!isCurrent()) return 'skipped';
      if (resp?.error || !Array.isArray(resp?.data?.jobs) || resp.data.ok === false || resp.data.streaming) {
        setStates((s) => ({
          ...s,
          [key]: { ...s[key], loading: false, error: resp?.error || 'We could not finish the search. Please try again.' },
        }));
        return 'error';
      }
      progress.finished.add(key);
      applyResult(key, resp.data);
      return coverageError(resp.data) ? 'partial' : 'ok';
    },
    [applyResult],
  );

  /**
   * Show the board the server already built for these params. Returns
   * 'fresh' or 'partial' (completed read), 'shown' (stale, a scan should follow),
   * 'preview' (stream the full results over it), or 'none'. A failed read
   * is just "nothing stored".
   */
  const loadSnapshot = useCallback(
    async (
      params: WorkdayJobsParams,
      progress: SnapshotProgress,
      mode: 'opening' | 'background' | 'forced',
      isCurrent: () => boolean,
    ): Promise<SnapshotKind> => {
      const allowPreview = mode !== 'background';
      let snap: BoardSnapshot | undefined;
      try {
        snap = (await apiService.getBoardSnapshot(
          allowPreview ? { ...params, include_preview: true } : params,
        )).data;
        if (progress.closed || !isCurrent() || (snap?.preview && !allowPreview)) return 'none';
      } catch {
        return 'none';
      }
      const through = snap?.seen_through;
      if (typeof through === 'string' && through.trim()) {
        setSeenThrough((prev) => prev ?? through);
      }
      if (!snap?.available) return 'none';
      let shown = false;
      let incomplete = false;
      const provisional = !!snap.preview || mode === 'forced';
      for (const key of ['workday', 'careers', 'mncs'] as const) {
        if (progress.finished.has(key)) continue;
        const data = snap.sources?.[key];
        if (data && data.ok !== false && !data.streaming && Array.isArray(data.jobs) && (!snap.preview || data.jobs.length)) {
          applyResult(key, data, provisional);
          progress.jobs[key] = data.jobs;
          if (coverageError(data)) incomplete = true;
          shown = true;
        } else if (snap.fresh && !provisional) {
          incomplete = true;
          setStates((s) => ({ ...s, [key]: { ...EMPTY_STATE, error: 'Source unavailable.' } }));
        }
      }
      if (!shown) return 'none';
      if (provisional) {
        setPreview(true);
        return 'preview';
      }
      if (snap.fresh && incomplete) return 'partial';
      const built = snap.built_at ? Date.parse(snap.built_at) : NaN;
      if (stagingRef.current) stagedBuiltRef.current = Number.isFinite(built) ? built : null;
      else setBuiltAt(Number.isFinite(built) ? built : null);
      return snap.fresh ? 'fresh' : 'shown';
    },
    [applyResult],
  );

  const resetBoard = useCallback(() => {
    sourcesRef.current = INIT_SOURCES;
    setSources(INIT_SOURCES);
    setPolicies(INIT_POLICIES);
    setStates(INIT_STATES);
    setBuiltAt(null);
    setHasResult(false);
    setResumeSkillCount(null);
    setArrivedIds(new Set());
    setPreview(false);
    setPendingNewIds([]);
    stagingRef.current = false;
    stagedRef.current = null;
  }, []);

  // Full scans are serialized because the server persists one board per
  // account. The small snapshot read can start as soon as Search is pressed.
  // Publish only the latest edit and reuse its promise when the queue drains.
  const prepareSearch = useCallback((opts?: ScanOptions) => {
    const next = titlesRef.current;
    if (!runningRef.current || !next.length) return;
    if (!queuedRef.current && scannedRef.current && sameTitles(next, scannedRef.current)) return;
    const params = boardParams(next, opts);
    const owner = currentAccountKey();
    const key = JSON.stringify([owner, params]);
    if (key === queuedRef.current?.key) return;
    const id = ++requestId.current;
    const isCurrent = () => id === requestId.current && owner === currentAccountKey();
    resetBoard();
    setSearching(true);
    setRefreshing(false);
    setLastScanTitles(next);
    const progress = snapshotProgress();
    queuedRef.current = { key, progress, read: loadSnapshot(params, progress, 'forced', isCurrent) };
  }, [loadSnapshot, resetBoard]);

  const run = useCallback(
    async (
      force: boolean,
      opts?: ScanOptions,
      reason?: BoardRunReason,
    ) => {
      // Snapshot the ref the moment the scan starts so all three sources search
      // the exact same title set, even if the user keeps editing mid-scan.
      const titlesSnapshot = titlesRef.current;
      if (titlesSnapshot.length === 0 || runningRef.current) return 'skipped' as const;
      runningRef.current = true;
      const params = boardParams(titlesSnapshot, opts);
      const owner = currentAccountKey();
      const queued = queuedRef.current;
      queuedRef.current = null;
      const prepared = queued?.key === JSON.stringify([owner, params]) ? queued : null;
      const id = prepared ? requestId.current : ++requestId.current;
      const isCurrent = () => id === requestId.current && owner === currentAccountKey();
      const changed = !!queued || (!!scannedRef.current && !sameTitles(titlesSnapshot, scannedRef.current));
      scannedRef.current = titlesSnapshot;
      if (changed && !prepared) resetBoard();
      setLastScanTitles(titlesSnapshot);
      // Opening or changing the search can return a scored preview on a
      // cache miss. Do not request one when the reader already has results.
      // An explicit sync always runs a complete scan, even on a cache hit.
      // A retry belongs to the displayed search. An edit always needs all
      // three sources, even if only one failed on the previous search.
      const retry = reason === 'retry' && !changed;
      const bypass = (force && reason === 'manual') || reason === 'retry';
      const mode = bypass ? 'forced' : changed || !hasResultRef.current ? 'opening' : 'background';

      // The 30-minute tick is STAGED once something is on screen: what it
      // brings is compared with what the reader is looking at, and only roles
      // they have not seen are offered ("5 new roles"), never reshuffled in.
      // "Check now" (manual, not forced) is staged too: it offers what is new.
      let staged = retry ? !!stagedRef.current
        : !changed && (reason === 'interval' || (reason === 'manual' && !force)) && hasResultRef.current;
      setPendingNewIds([]);
      setSearching(!staged);
      stagingRef.current = staged;
      if (staged) setRefreshing(true);
      if (!retry) stagedRef.current = staged ? { ...sourcesRef.current } : null;
      stagedBuiltRef.current = null;
      let outcome: SyncOutcome = 'ok';
      const progress = prepared?.progress ?? snapshotProgress();
      // Keep scored cards until a retry finishes. A failed poll may have
      // streamed only a small, unscored subset of the original cards.
      if (retry) progress.jobs = { ...sourcesRef.current };
      try {
        // Only explicit searches always need all three scans. Their preview
        // can race the scans without blocking dispatch or completion.
        const read = retry || (bypass && !changed && hasResultRef.current)
          ? null
          : prepared?.read ?? loadSnapshot(params, progress, mode, isCurrent);
        const snapshot = !bypass && read ? await read : 'none';
        if (!isCurrent()) return 'skipped';
        if (snapshot === 'shown' && !staged) {
          // A stored board is on screen but due for an update (owner,
          // 2026-11-16: a reload must not "scan again"). It stays as it is
          // and the update runs behind it, offering only what is new.
          staged = true;
          setSearching(false);
          stagingRef.current = true;
          stagedRef.current = { ...sourcesRef.current, ...progress.jobs };
          setRefreshing(true);
        }
        if (snapshot === 'partial') outcome = 'partial';
        else if (snapshot !== 'fresh') {
          const scan = (key: SourceKey, fn: typeof apiService.searchWorkdayJobs) => {
            if (retry && !states[key].error) return 'ok' as const;
            return runOne(key, fn.bind(apiService), {
              ...params, force_refresh: bypass,
              ...(retry && key === 'mncs' ? { retry_failed: true } : {}),
            }, progress, isCurrent);
          };
          const results = await Promise.all([
            scan('workday', apiService.searchWorkdayJobs),
            scan('careers', apiService.searchCareerPagesJobs),
            scan('mncs', apiService.searchMncJobs),
          ]);
          if (!isCurrent()) return 'skipped';
          // Keeping a stale snapshot on screen must not reset its age.
          if (results.every((status) => status === 'error')) outcome = 'error';
          else if (results.some((status) => status !== 'ok')) outcome = 'partial';
          else if (!retry) {
            if (staged) stagedBuiltRef.current = Date.now();
            else setBuiltAt(Date.now());
          }
        }
      } finally {
        progress.closed = true;
        runningRef.current = false;
        stagingRef.current = false;
        setSearching(false);
        if (isCurrent()) setPreview(false);
        else if (owner !== currentAccountKey()) {
          queuedRef.current = null;
          scannedRef.current = null;
          setLastScanTitles(null);
          setSeenThrough(null);
          resetBoard();
        }
        setRefreshing(false);
      }
      if (staged && stagedRef.current && outcome !== 'error') {
        const on = new Set(
          mergeJobs(sourcesRef.current.workday, sourcesRef.current.careers, sourcesRef.current.mncs).map((j) => j.job_id),
        );
        const next = stagedRef.current;
        const fresh = mergeJobs(next.workday, next.careers, next.mncs)
          .filter((j) => !j.related_opportunity)
          .map((j) => j.job_id)
          .filter((id) => !on.has(id));
        if (fresh.length === 0) {
          // Nothing new to the reader: take the refresh quietly.
          setSources(next);
          if (stagedBuiltRef.current) setBuiltAt(stagedBuiltRef.current);
          stagedRef.current = null;
          setPendingNewIds([]);
        } else {
          // Stage new IDs, but keep each existing job and its score explanation
          // together when a resume or the scorer changes in the background.
          setSources((prev) => {
            const updated = { ...prev };
            for (const key of ['workday', 'careers', 'mncs'] as const) {
              const byId = new Map(next[key].map((job) => [job.job_id, job]));
              updated[key] = prev[key].map((job) => {
                const candidate = byId.get(job.job_id);
                return candidate && candidate.apply_link === job.apply_link ? candidate : job;
              });
            }
            return updated;
          });
          setPendingNewIds(fresh);
        }
      }
      return outcome;
    },
    [runOne, loadSnapshot, resetBoard, states],
  );

  const applyPending = useCallback(() => {
    const next = stagedRef.current;
    if (!next) return;
    setSources(next);
    if (stagedBuiltRef.current) setBuiltAt(stagedBuiltRef.current);
    stagedRef.current = null;
    setArrivedIds(new Set(pendingNewIds));
    setPendingNewIds([]);
  }, [pendingNewIds]);
  // The highlight is a moment, not a state: it clears itself.
  useEffect(() => {
    if (!arrivedIds.size) return;
    const id = window.setTimeout(() => setArrivedIds(new Set()), 8000);
    return () => window.clearTimeout(id);
  }, [arrivedIds]);

  const jobs = useMemo(() => mergeJobs(sources.workday, sources.careers, sources.mncs), [sources]);
  hasResultRef.current = hasResult;
  const policy = useMemo(
    () => mergePolicies([policies.workday, policies.careers, policies.mncs]),
    [policies],
  );

  const loading = searching || states.workday.loading || states.careers.loading || states.mncs.loading;
  const progress = useMemo(() => {
    const done = states.workday.tenantsDone + states.careers.tenantsDone + states.mncs.tenantsDone;
    const total =
      states.workday.tenantsTotal + states.careers.tenantsTotal + states.mncs.tenantsTotal;
    return { done, total };
  }, [states]);

  const canSearch = titles.length > 0;
  const titlesPending = useMemo(
    () => lastScanTitles ? !sameTitles(titles, lastScanTitles) : ready && titles.length > 0,
    [ready, lastScanTitles, titles],
  );

  return {
    jobs,
    loading,
    states,
    sourceLabels: SOURCE_LABELS,
    progress,
    ready,
    resumeSkillCount,
    hasResult,
    preview,
    titles,
    setTitles,
    resumeTitles,
    smartSuggestTitles,
    suggestingTitles,
    canSearch,
    lastScanTitles,
    titlesPending,
    policy,
    builtAt,
    seenThrough,
    run,
    prepareSearch,
    pendingNewCount: pendingNewIds.length,
    applyPending,
    arrivedIds,
    refreshing,
  };
}
