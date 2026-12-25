import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { TIMEZONE_CHANGED } from '@/lib/viewerTimezone';
import { currentAccountKey } from '@/lib/accountKey';
import { useAutoSync } from '@/hooks/useAutoSync';
import {
  loadCombinedPrefs,
  saveCombinedPrefs,
  useCombinedJobs,
  type CombinedJobsController,
} from '@/hooks/useCombinedJobs';
import { useJobTitles, type ResumeTitleSync } from '@/hooks/useJobTitles';
import { applyUrlKey, SENIORITY_LEVELS, type BoardSort, type SeniorityLevel } from '@/lib/careerJobs';
import { useSavedJobs } from '@/hooks/useSavedJobTabCounts';
import { savedStatus } from '@/lib/savedJobs';
import { HIDDEN_JOBS_CHANGED, loadHiddenJobIds, persistHiddenJobId, unhideJobId } from '@/lib/hiddenJobs';
import { isNewSince, selectForYouJobs } from '@/lib/forYouSelection';
import { ANYWHERE } from '@/lib/places';
import { isPassedOverIn, loadImpressions } from '@/lib/boardImpressions';
import { DescriptionLevelContext } from '@/hooks/useJobDescription';
import { withDescriptionLevel } from '@/lib/jobLevel';
import type { DescriptionLevel, ExperienceView, WorkdayJob, WorkdayRecency } from '@/types/jobs';

const AUTO_SYNC_MS = 30 * 60 * 1000;
/** The server rebuilds each active board every 30 minutes; look for the new
 *  one a couple of minutes after it is due. */
const SERVER_REBUILD_MS = 32 * 60 * 1000;
/** What every board request asks the server. Place and remote are filters on
 *  the board in the browser (src/lib/places.ts), so changing them is instant
 *  and the stored board is never replaced by a different search. */
const BOARD_SCAN = { location: '', remoteOnly: false, usOnly: true } as const;

const listTitles = (titles: string[]) =>
  titles.length > 3 ? `${titles.slice(0, 3).join(', ')} and ${titles.length - 3} more` : titles.join(', ');

/** "Added A, B. Removed C." - what a resume change did to the search titles. */
export function describeResumeSync(sync: Pick<ResumeTitleSync, 'added' | 'removed'>): string {
  return [
    sync.added.length ? `Added ${listTitles(sync.added)}.` : '',
    sync.removed.length ? `Removed ${listTitles(sync.removed)}.` : '',
  ].filter(Boolean).join(' ');
}

/** A level choice the user made on purpose, and the default it replaced. */
const SENIORITY_KEY = 'combined_jobs_seniority_v1';
interface SeniorityOverride {
  levels: SeniorityLevel[];
  includeUnknown: boolean;
  /** `levels.join('|')` of the default this replaced. When the default moves
   *  (a new resume, a changed onboarding level) the override is stale. */
  basis: string;
}

function readSeniorityOverride(): SeniorityOverride | null {
  try {
    const raw = window.localStorage.getItem(SENIORITY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SeniorityOverride>;
    if (!Array.isArray(parsed.levels) || typeof parsed.basis !== 'string') return null;
    return {
      levels: SENIORITY_LEVELS.filter((l) => parsed.levels!.includes(l)),
      basis: parsed.basis,
      includeUnknown: parsed.includeUnknown !== false,
    };
  } catch {
    return null;
  }
}

function writeSeniorityOverride(v: SeniorityOverride | null): void {
  try {
    if (v) window.localStorage.setItem(SENIORITY_KEY, JSON.stringify(v));
    else window.localStorage.removeItem(SENIORITY_KEY);
  } catch {
    /* storage unavailable: the choice lasts for this session only */
  }
}

const basisOf = (view: ExperienceView | null) => (view?.levels ?? []).join('|');

/** "Show weaker matches" - remembered per browser. Default: folded away. */
const SHOW_WEAKER_KEY = 'aspirely.board.showWeaker.v1';

function readShowWeaker(): boolean {
  try {
    return window.localStorage.getItem(SHOW_WEAKER_KEY) === '1';
  } catch {
    return false;
  }
}

function writeShowWeaker(v: boolean): void {
  try {
    if (v) window.localStorage.setItem(SHOW_WEAKER_KEY, '1');
    else window.localStorage.removeItem(SHOW_WEAKER_KEY);
  } catch {
    /* storage unavailable: the choice lasts for this session only */
  }
}

/** Companies ticked in the grouped company checklist - remembered per browser. */
const COMPANIES_KEY = 'aspirely.board.companies.v1';

function readCompanies(): Set<string> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(COMPANIES_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeCompanies(keys: Set<string>): void {
  try {
    if (keys.size) window.localStorage.setItem(COMPANIES_KEY, JSON.stringify([...keys]));
    else window.localStorage.removeItem(COMPANIES_KEY);
  } catch {
    /* storage unavailable: the choice lasts for this session only */
  }
}

export type SponsorFilter = 'all' | 'friendly' | 'proven';
export type SortBy = BoardSort;
const sortKey = () => 'aspirely.board.sort.v1.' + currentAccountKey();

function readSort(): SortBy {
  try {
    const stored = window.localStorage.getItem(sortKey());
    if (stored === 'score' || stored === 'highest' || stored === 'posted') return stored;
  } catch { /* Storage is optional. */ }
  return 'score';
}

interface CombinedJobsContextValue extends CombinedJobsController, ReturnType<typeof selectForYouJobs> {
  hiddenJobIds: Set<string>;
  hideJob: (jobId: string, applyLink?: string) => void;
  /** Undo a hide (the triage toast's Undo). */
  unhideJob: (jobId: string, applyLink?: string) => void;
  /** Companies the board is narrowed to (`companyKeyOf`). Empty = all. */
  companies: Set<string>;
  setCompanies: (keys: Set<string>) => void;
  /** Fold likely reposts under their first card. Default on. */
  collapseReposts: boolean;
  setCollapseReposts: (v: boolean) => void;
  getJobStatus: (jobId: string, applyLink?: string) => string | null;
  /** Live countdown / freshness from the background auto-sync. */
  lastSyncedAt: number | null;
  secondsUntilNext: number | null;
  sync: (force: boolean) => void;
  searchQueued: boolean;
  titleDraft: string;
  setTitleDraft: (value: string) => void;
  /** The browser is offline; the board waits and catches up after. */
  offline: boolean;
  /** The last refresh failed and is being retried; the list is the last good one. */
  refreshFailing: boolean;
  /** Begin scanning (called the first time the Jobs tab opens). Idempotent. */
  ensureStarted: () => void;

  // Server-side scan params (drive the next sync).
  /** United States only facet (default ON). Sent to the scan as `us_only`. */
  /** Where to work: an ISO country code or `ANYWHERE`. Replaces the old
   *  US-only switch, which is derived from it. */
  country: string;
  setCountry: (code: string) => void;
  /** A state, province or region of `country`, or ''. */
  region: string;
  setRegion: (v: string) => void;
  usOnly: boolean;
  setUsOnly: (v: boolean) => void;
  /** US-only narrowing: full state name / "Remote" / "" for anywhere. */
  usState: string;
  setUsState: (v: string) => void;
  /** US-only narrowing: optional city. */
  city: string;
  setCity: (v: string) => void;
  /** Free-text location, used only when `usOnly` is OFF. */
  location: string;
  setLocation: (v: string) => void;
  /** The effective location string the next scan will send (composed). */
  scanLocation: string;
  remoteOnly: boolean;
  setRemoteOnly: (v: boolean) => void;
  customizeOpen: boolean;
  setCustomizeOpen: (v: boolean | ((p: boolean) => boolean)) => void;
  /** Reset every server-side scope control to its default. */
  resetScope: () => void;

  // Client-side view filters (persist across navigation).
  search: string;
  setSearch: (v: string) => void;
  recency: WorkdayRecency;
  setRecency: (v: WorkdayRecency) => void;
  /** Levels the board shows. `[]` = every level. Opens on the candidate's
   *  own (`experienceView`); a deliberate change is remembered. */
  seniorityLevels: SeniorityLevel[];
  includeUnknown: boolean;
  includeAttainable: boolean;
  setSeniorityLevels: (v: SeniorityLevel[], includeUnknown?: boolean) => void;
  /** Back to the candidate's own levels. */
  resetSeniorityLevels: () => void;
  /** Where the default came from, for the "Showing ... because ..." line. */
  experienceView: ExperienceView | null;
  minScore: number;
  setMinScore: (v: number) => void;
  sponsorFilter: SponsorFilter;
  setSponsorFilter: (v: SponsorFilter) => void;
  /** When false (default), roles already in the apply funnel are hidden. */
  showApplied: boolean;
  setShowApplied: (v: boolean) => void;
  sortBy: SortBy;
  setSortBy: (v: SortBy) => void;
  page: number;
  setPage: (v: number | ((p: number) => number)) => void;
  /** Weak and unlikely matches are folded away unless this is on. */
  showRelated: boolean;
  setShowRelated: (v: boolean) => void;
  showWeaker: boolean;
  setShowWeaker: (v: boolean) => void;
  /** End of the previous visit (ISO UTC), or null when unknown. */
  seenThrough: string | null;
  /** True for a card first seen after the previous visit ended. */
  isNewJob: (job: Pick<WorkdayJob, 'first_seen_at'>) => boolean;
  /** Show only cards new since the previous visit. */
  newOnly: boolean;
  setNewOnly: (v: boolean) => void;
}

const CombinedJobsContext = createContext<CombinedJobsContextValue | null>(null);

/**
 * Hosts the combined job feed ABOVE the router outlet so the scan (and its
 * 30-min background auto-sync) survive navigating between pages - clicking
 * "Sync now" and leaving the tab no longer aborts it. Lazy: nothing fetches
 * until `ensureStarted()` fires (the Jobs tab mounting), so users who never
 * open Jobs pay nothing.
 */
export function CombinedJobsProvider({ children }: { children: React.ReactNode }) {
  const [started, setStarted] = useState(false);
  const feed = useCombinedJobs(started);

  // Scan params hydrate from the same versioned key the hook's titles use, so
  // the whole saved setup survives reloads together.
  const [initialPrefs] = useState(loadCombinedPrefs);
  const [country, setCountryState] = useState<string>(
    initialPrefs.country ?? (initialPrefs.usOnly === false ? ANYWHERE : 'US'),
  );
  const [region, setRegion] = useState<string>(country === ANYWHERE ? '' : initialPrefs.region ?? initialPrefs.usState ?? '');
  const [city, setCity] = useState(country === ANYWHERE ? '' : initialPrefs.city ?? '');
  const setCountry = useCallback((code: string) => {
    if (country === code) return;
    setRegion('');
    setCity('');
    setCountryState(code);
  }, [country]);
  // The old switch and state picker, kept as views of the new choice.
  const usOnly = country === 'US';
  const setUsOnly = useCallback((v: boolean) => setCountry(v ? 'US' : ANYWHERE), [setCountry]);
  const usState = usOnly ? region : '';
  const setUsState = setRegion;
  // Place is a filter on the stored board, not a scan parameter (see
  // `scanLocation` below and src/lib/places.ts).
  const [remoteOnly, setRemoteOnlyState] = useState(initialPrefs.remoteOnly ?? false);
  const setRemoteOnly = useCallback((v: boolean) => setRemoteOnlyState(v), []);
  const place = useMemo(() => ({ country, region, city, remoteOnly }), [country, region, city, remoteOnly]);
  const [location, setLocation] = useState(initialPrefs.location ?? '');
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [searchQueued, setSearchQueued] = useState(false);
  // Null distinguishes an untouched date filter from an explicit Today.
  const [chosenRecency, setRecency] = useState<WorkdayRecency | null>(null);
  const [defaultRecency, setDefaultRecency] = useState<WorkdayRecency>('today');
  const recency = chosenRecency ?? defaultRecency;
  const datedSearch = useRef<string | null>(null);
  const scannedTitlesKey = JSON.stringify(feed.lastScanTitles ?? []);
  // Opens on the candidate's OWN levels. It opened on every level until
  // 2026-10-02, and every current user is early-career: a zero-year user's
  // first screen held an architect role and two executive ones.
  const { experienceView, resumeSync, undoResumeSync, syncRevision } = useJobTitles(started);
  const [includeAttainable, setIncludeAttainable] = useState(() => !readSeniorityOverride());
  const [includeUnknown, setIncludeUnknown] = useState(() => readSeniorityOverride()?.includeUnknown ?? true);
  const [seniorityLevels, setSeniorityState] = useState<SeniorityLevel[]>(
    () => readSeniorityOverride()?.levels ?? [],
  );
  useEffect(() => {
    if (!experienceView) return;
    const saved = readSeniorityOverride();
    if (saved && saved.basis === basisOf(experienceView)) {
      setIncludeAttainable(false);
      setSeniorityState(saved.levels);
      setIncludeUnknown(saved.includeUnknown);
      return;
    }
    if (saved) writeSeniorityOverride(null); // the default moved under it
    setIncludeAttainable(true);
    setSeniorityState(experienceView.levels);
    setIncludeUnknown(true);
  }, [experienceView]);
  const setSeniorityLevels = useCallback(
    (levels: SeniorityLevel[], unknown = includeUnknown) => {
      const ordered = SENIORITY_LEVELS.filter((l) => levels.includes(l));
      setIncludeAttainable(false);
      setSeniorityState(ordered);
      setIncludeUnknown(unknown);
      writeSeniorityOverride({ levels: ordered, includeUnknown: unknown, basis: basisOf(experienceView) });
    },
    [experienceView, includeUnknown],
  );
  const resetSeniorityLevels = useCallback(() => {
    writeSeniorityOverride(null);
    setIncludeAttainable(true);
    setSeniorityState(experienceView?.levels ?? []);
    setIncludeUnknown(true);
  }, [experienceView]);
  const [minScore, setMinScore] = useState(0);
  const [sponsorFilter, setSponsorFilter] = useState<SponsorFilter>('friendly');
  // Discovery default: hide already-applied so the list stays actionable.
  const [showApplied, setShowApplied] = useState(false);
  const [sortBy, setSortState] = useState<SortBy>(readSort);
  const setSortBy = useCallback((value: SortBy) => {
    setSortState(value);
    try { window.localStorage.setItem(sortKey(), value); } catch { /* Keep in memory. */ }
  }, []);
  const [page, setPage] = useState(1);
  const [showRelated, setShowRelated] = useState(false);
  const [showWeaker, setShowWeakerState] = useState(readShowWeaker);
  const setShowWeaker = useCallback((v: boolean) => {
    setShowWeakerState(v);
    writeShowWeaker(v);
  }, []);
  const [newOnly, setNewOnly] = useState(false);
  const seenThrough = feed.seenThrough ?? null;
  const isNewJob = useCallback(
    (job: Pick<WorkdayJob, 'first_seen_at'>) => isNewSince(job, seenThrough),
    [seenThrough],
  );
  // Read ONCE, as the visit began: this visit's own impressions (recorded by
  // the panel) take effect next visit, so the board never reshuffles under
  // the user mid-session.
  const [impressions] = useState(() => loadImpressions());
  const isPassedOver = useCallback(
    (job: WorkdayJob) => isPassedOverIn(impressions, job.job_id),
    [impressions],
  );
  const { data: savedJobs, isLoading: loadingSaved } = useSavedJobs(started);
  const [hiddenJobIds, setHiddenJobIds] = useState(loadHiddenJobIds);
  useEffect(() => {
    const refresh = (event: Event) => {
      const keys = (event as CustomEvent<string[]>).detail;
      setHiddenJobIds(Array.isArray(keys) ? new Set(keys) : loadHiddenJobIds());
    };
    window.addEventListener(HIDDEN_JOBS_CHANGED, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(HIDDEN_JOBS_CHANGED, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  const hideJob = useCallback((jobId: string, applyLink?: string) => {
    setHiddenJobIds(persistHiddenJobId(jobId, applyLink));
  }, []);
  const unhideJob = useCallback((jobId: string, applyLink?: string) => {
    setHiddenJobIds(unhideJobId(jobId, applyLink));
  }, []);
  const [companies, setCompaniesState] = useState<Set<string>>(readCompanies);
  const setCompanies = useCallback((keys: Set<string>) => {
    const next = new Set(keys);
    setCompaniesState(next);
    writeCompanies(next);
  }, []);
  const [collapseReposts, setCollapseReposts] = useState(true);
  const statusIndex = useMemo(() => {
    const ids = new Map<string, string>();
    const urls = new Map<string, string>();
    for (const saved of savedJobs ?? []) {
      const status = savedStatus(saved);
      ids.set(saved.job_id, status);
      const key = applyUrlKey(saved.job_data?.apply_link);
      if (key && !urls.has(key)) urls.set(key, status);
    }
    return { ids, urls };
  }, [savedJobs]);
  const getJobStatus = useCallback((jobId: string, applyLink?: string, urlKey?: string) =>
    statusIndex.ids.get(jobId) || statusIndex.urls.get(urlKey ?? applyUrlKey(applyLink)) || null,
  [statusIndex]);
  const [descriptions, setDescriptions] = useState(new Map<string, DescriptionLevel>());
  const rememberLevel = useCallback((id: string, url: string, level: DescriptionLevel) => {
    setDescriptions((current) => new Map(current).set(JSON.stringify([id, url]), level));
  }, []);
  const available = useMemo(() => {
    // A fast preview can beat the applied-job index to the browser.
    if (feed.preview && !showApplied && loadingSaved) return [];
    return showRelated ? feed.jobs : feed.jobs.filter(job => !job.related_opportunity);
  }, [feed.jobs, feed.preview, loadingSaved, showApplied, showRelated]);
  const jobs = useMemo(() => descriptions.size ? available.map((job) =>
    withDescriptionLevel(job, descriptions.get(JSON.stringify([job.job_id, job.apply_link || '']))),
  ) : available, [descriptions, available]);
  const preferredTitles = feed.lastScanTitles?.length ? feed.lastScanTitles
    : feed.titles?.length ? feed.titles : feed.resumeTitles;
  const selection = useMemo(() => selectForYouJobs(jobs, {
    includeAttainable,
    preferredTitles, recency, search, seniorityLevels, includeUnknown, minScore, sponsorFilter, showApplied, sortBy,
    hiddenJobIds, getJobStatus, showRelated, showWeaker, seenThrough, newOnly, isPassedOver,
    companies, collapseReposts, place,
  }), [jobs, includeAttainable, preferredTitles, recency, search, seniorityLevels, includeUnknown, minScore, sponsorFilter,
    showApplied, sortBy, hiddenJobIds, getJobStatus, showRelated, showWeaker, seenThrough, newOnly,
    isPassedOver, companies, collapseReposts, place]);

  useEffect(() => {
    if (chosenRecency !== null || datedSearch.current === scannedTitlesKey ||
        !started || !feed.ready || !feed.hasResult ||
        (feed.loading && !feed.preview) || loadingSaved) return;
    // A preview or stale board can contain this week's matches but none today.
    // Pick the right window now and confirm it when all scans finish.
    if (!feed.preview && !feed.refreshing) datedSearch.current = scannedTitlesKey;
    setDefaultRecency(selection.initialRecency);
  }, [chosenRecency, scannedTitlesKey, started, feed.ready, feed.hasResult, feed.loading, feed.refreshing,
    feed.preview, loadingSaved, selection.initialRecency]);

  const ensureStarted = useCallback(() => setStarted(true), []);

  const resetScope = useCallback(() => {
    setCountry('US');
    setRegion('');
    setCity('');
    setLocation('');
    setRemoteOnly(false);
  }, []);

  // The scan never narrows by place: the server did not read it (inventory
  // feed), and a different `location` made the stored board look stale, so a
  // state pick started three fresh scans. Place filters the board instead
  // (`place`). Only "US or not" still reaches the server.
  const scanLocation = '';

  // Write-through persistence for the scan params only. Titles are persisted
  // by the shared `useJobTitles` store (into the same key), so both surfaces
  // save one set instead of racing two.
  useEffect(() => {
    if (!feed.ready) return;
    saveCombinedPrefs({ location, remoteOnly, usOnly, usState, city, country, region });
  }, [feed.ready, location, remoteOnly, usOnly, usState, city, country, region]);

  const autoSync = useAutoSync({
    enabled: started && feed.ready,
    intervalMs: AUTO_SYNC_MS,
    // Aim the next look at the server's next rebuild of this board.
    nextDueAt: feed.builtAt != null ? feed.builtAt + SERVER_REBUILD_MS : null,
    // "Today" / "Yesterday" are the viewer's calendar days: re-scan just past
    // local midnight rather than up to 30 minutes later.
    refreshOnNewDay: true,
    isBusy: feed.loading || feed.refreshing,
    onSync: async (force, reason) => {
      const outcome = await feed.run(force, BOARD_SCAN, reason);
      if (outcome === 'ok') broadcastRefreshed();
      return outcome;
    },
  });

  // Several open tabs: when one refreshes, the others re-arm their countdown
  // (so they do not all ask at once) and quietly pick up the stored board,
  // which offers its new roles the same way ("5 new roles").
  const channelRef = useRef<BroadcastChannel | null>(null);
  const tabId = useRef(Math.random().toString(36).slice(2));
  function broadcastRefreshed() {
    try {
      channelRef.current?.postMessage({ type: 'board-refreshed', from: tabId.current, at: Date.now() });
    } catch {
      /* a closed channel is not worth an error */
    }
  }
  const { touch } = autoSync;
  const runRef = useRef(feed.run);
  runRef.current = feed.run;
  const scanArgsRef = useRef(BOARD_SCAN);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('aspirely-board');
    channelRef.current = channel;
    channel.onmessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; from?: string } | null;
      if (!msg || msg.type !== 'board-refreshed' || msg.from === tabId.current) return;
      touch();
      if (document.visibilityState === 'visible') {
        void runRef.current(false, scanArgsRef.current, 'interval');
      }
    };
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [touch]);

  // A resume change that replaced titles: say what moved, with Undo, and
  // re-scan a feed that already ran on the old titles instead of leaving
  // "Title changes need Search" for the seeker to notice.
  const seenRevision = useRef(syncRevision);
  // Let edits made by the same click reach the shared title store before
  // starting the search. Coalesce requests while a scan or snapshot is busy.
  const { sync: startSync } = autoSync;
  const sync = useCallback((force: boolean) => {
    if (force) setSearchQueued(true);
    else startSync(false);
  }, [startSync]);
  useEffect(() => {
    if (!searchQueued || !feed.ready) return;
    if (feed.loading || feed.refreshing) {
      if (feed.canSearch && feed.titlesPending) feed.prepareSearch(BOARD_SCAN);
      return;
    }
    setSearchQueued(false);
    if (feed.canSearch) startSync(true);
  }, [searchQueued, feed.loading, feed.refreshing, feed.ready, feed.canSearch, feed.titlesPending,
    feed.titles, feed.prepareSearch, startSync]);
  useEffect(() => {
    if (syncRevision === seenRevision.current) return;
    seenRevision.current = syncRevision;
    if (feed.hasResult || feed.loading) sync(true);
  }, [syncRevision, feed.hasResult, feed.loading, sync]);
  // "Today" is the viewer's calendar day. When the zone moves - travel, a DST
  // switch, or a zone pinned in Settings - the feed re-fetches at once rather
  // than showing the old zone's days until the next 30-minute tick.
  useEffect(() => {
    const onZone = () => {
      if (feed.hasResult) sync(true);
    };
    window.addEventListener(TIMEZONE_CHANGED, onZone);
    return () => window.removeEventListener(TIMEZONE_CHANGED, onZone);
  }, [feed.hasResult, sync]);
  const toastedSync = useRef<number | null>(null);
  useEffect(() => {
    if (!resumeSync || toastedSync.current === resumeSync.id) return;
    toastedSync.current = resumeSync.id;
    toast('Job titles updated from your resume', {
      description: describeResumeSync(resumeSync),
      action: { label: 'Undo', onClick: undoResumeSync },
      duration: 12000,
    });
  }, [resumeSync, undoResumeSync]);

  const value: CombinedJobsContextValue = {
    ...feed,
    jobs,
    ...selection,
    hiddenJobIds,
    hideJob,
    unhideJob,
    companies,
    setCompanies,
    collapseReposts,
    setCollapseReposts,
    getJobStatus,
    // When the board on screen was BUILT, not when this tab last asked: a
    // stored board read at 10:05 that the server built at 09:50 is 15 min old.
    lastSyncedAt: feed.builtAt ?? autoSync.lastSyncedAt,
    secondsUntilNext: autoSync.secondsUntilNext,
    offline: autoSync.offline,
    refreshFailing: autoSync.failing,
    sync,
    searchQueued,
    titleDraft,
    setTitleDraft,
    ensureStarted,
    country,
    setCountry,
    region,
    setRegion,
    usOnly,
    setUsOnly,
    usState,
    setUsState,
    city,
    setCity,
    location,
    setLocation,
    scanLocation,
    remoteOnly,
    setRemoteOnly,
    customizeOpen,
    setCustomizeOpen,
    resetScope,
    search,
    setSearch,
    recency,
    setRecency,
    seniorityLevels,
    includeUnknown,
    includeAttainable,
    setSeniorityLevels,
    resetSeniorityLevels,
    experienceView,
    minScore,
    setMinScore,
    sponsorFilter,
    setSponsorFilter,
    showApplied,
    setShowApplied,
    sortBy,
    setSortBy,
    page,
    setPage,
    showRelated,
    setShowRelated,
    showWeaker,
    setShowWeaker,
    seenThrough,
    isNewJob,
    newOnly: newOnly && !!seenThrough,
    setNewOnly,
  };

  return (
    <CombinedJobsContext.Provider value={value}>
      <DescriptionLevelContext.Provider value={rememberLevel}>{children}</DescriptionLevelContext.Provider>
    </CombinedJobsContext.Provider>
  );
}

export function useCombinedJobsCtx(): CombinedJobsContextValue {
  const ctx = useContext(CombinedJobsContext);
  if (!ctx) throw new Error('useCombinedJobsCtx must be used within CombinedJobsProvider');
  return ctx;
}
