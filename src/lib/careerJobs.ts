import { fitBandRankOf, isFitScored } from '@/components/job-search/fitBands';
import { APPLIED_PIPELINE_STATUSES } from '@/lib/savedJobs';
import type { Job, WorkdayJob, WorkdayRecency } from '@/types/jobs';

/**
 * Shared career-portal helpers used by the combined Job Opportunities feed.
 * (The per-catalog CareerPortals panel keeps its own copies intentionally  - 
 * this module exists so the combined feed can merge/normalize without
 * reaching into that component.)
 */

/**
 * Recency windows are calendar-day buckets in the VIEWER's timezone (the
 * client sends tz_offset_minutes with every scan; the backend computes
 * days_ago against the user's local today).
 *
 * Today and Yesterday are SINGLE days, so a seeker can work through today's
 * roles and then yesterday's without seeing the same card twice. The wider
 * windows are cumulative and say so ("Last 3 days" includes today). The old
 * "Since yesterday" chip was cumulative too, and showed today's roles again.
 */
export const RECENCY_OPTIONS: Array<{
  key: WorkdayRecency;
  label: string;
  minDays: number;
  maxDays: number;
}> = [
  { key: 'today', label: 'Today', minDays: 0, maxDays: 0 },
  { key: 'yesterday', label: 'Yesterday', minDays: 1, maxDays: 1 },
  { key: '3d', label: 'Last 3 days', minDays: 0, maxDays: 2 },
  { key: '7d', label: 'Last 7 days', minDays: 0, maxDays: 6 },
  { key: '30d', label: 'Last 30 days', minDays: 0, maxDays: 29 },
];

/** The one label for a posting's age, built from the SAME number the recency
 *  chips filter on, so a card can never say "today" under Yesterday. The
 *  vendor's own `posted_text` ("Posted Today") is frozen at scan time and
 *  goes stale overnight; it is used only when there is no number - an
 *  undated row's "First seen ..." reading. */
export function postedAgeLabel(j: Pick<WorkdayJob, 'days_ago' | 'first_seen_days_ago' | 'posted_text'>): string {
  const days = recencyAgeOf(j);
  const prefix = j.days_ago == null ? 'First seen' : 'Posted';
  if (typeof days === 'number' && Number.isFinite(days)) {
    if (days <= 0) return `${prefix} today`;
    if (days === 1) return `${prefix} yesterday`;
    return `${prefix} ${Math.round(days)} days ago`;
  }
  return (j.posted_text || '').trim();
}

const STATE_CODES = new Set([
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA',
  'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
  'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
  'VA','WA','WV','WI','WY','DC',
]);
const STATE_NAMES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA',
  colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA',
  hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
  kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD',
  massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS',
  missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV',
  'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM',
  'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH',
  oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX',
  utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA',
  'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
  'washington, d.c.': 'DC', 'district of columbia': 'DC',
};

/** The four choices the seniority filter offers, plus 'any'. */
export type SeniorityView = 'any' | 'intern' | 'entry' | 'mid' | 'senior' | 'staff';

/** Backend band (`fit_score.LEVELS`) -> the view it belongs under.
 *
 *  The backend stores seven bands; this filter offers four. Without this map
 *  `seniorityOf(j) === view` silently hides every `staff`, `director` and
 *  `executive` posting under EVERY non-"any" choice, because none of those
 *  three is a choice - the rows do not fail the filter so much as fall
 *  through the floor. */
const VIEW_OF_BAND: Record<string, SeniorityView> = {
  intern: 'intern',
  entry: 'entry',
  mid: 'mid',
  senior: 'senior',
  // "Staff+" is its own view since 2026-10-03. As one "Senior+" view, a
  // four-year candidate on Mid + Senior was shown principal and director roles.
  staff: 'staff',
  // Was missing, so every `principal` posting fell through to the `?? 'mid'`
  // default below and was shown to mid-level candidates (2,244 live, 2026-10).
  principal: 'staff',
  director: 'staff',
  executive: 'staff',
};

/** Title-based seniority, mirroring the backend classifier - a fallback for
 *  streamed rows that don't carry the field yet, so seniority filtering works
 *  mid-scan.
 *
 *  Returns a BAND, or 'unknown'. Unmarked titles are 'unknown', never 'mid':
 *  "Software Engineer", "Data Analyst" and "Registered Nurse" state no level,
 *  which is most of the market, and calling them mid asserts a level the
 *  employer never wrote and hides them from every other view. That is the same
 *  rule `job_inventory_service.seniority_of` documents on the server.
 *
 *  The pattern list mirrors `fit_score.title_level`, including the two
 *  corrections that mattered most there: `manager` / `lead` are NOT senior
 *  markers ("Lead Cashier", "Restaurant Shift Manager"), and the early-career
 *  vocabulary covers how large employers really title a graduate pipeline. */
export function seniorityOf(j: WorkdayJob): string {
  if (j.posted_seniority) return j.posted_seniority;
  if (j.seniority) return j.seniority;
  const t = (j.title || '').toLowerCase();
  if (/\b(intern|internship|co-?op|summer analyst)\b/.test(t)) return 'intern';
  if (/\b(chief|vp|svp|evp|vice president|head of|president)\b/.test(t)) return 'executive';
  if (/\b(director|principal|distinguished|fellow)\b/.test(t)) return 'director';
  if (/\b(staff|architect)\b/.test(t) && !/\bstaff (nurse|accountant|pharmacist|technician)\b/.test(t))
    return 'staff';
  if (/\b(senior|sr\.?|iii|iv|[34])\b/.test(t)) return 'senior';
  if (/\b(junior|jr\.?|associate|assistant|entry[- ]?level|new ?grad(uate)?|recent graduate|university grad(uate)?|campus (hire|recruit)|early[- ]career|rotational|trainee|apprentice|graduate|fresher|level ?1|i|1)\b/.test(t))
    return 'entry';
  // Rung two of a numbered ladder is NOT entry: live "Software Engineer II"
  // postings ask for 3+ years and "Program Manager 2" for 6-8. Mirrors
  // `fit_score.title_level` (fit-v2.3).
  if (/\b(level ?2|ii|2)\b/.test(t)) return 'mid';
  // The band said in words (mirrors `fit_score` rung 8): "Mid-Level ...",
  // "Intermediate Developer"; "Intermediate Care" is a hospital unit.
  // "Early-Mid Level" / "Entry-Mid" span two bands: left to the years.
  if (/(?<!(?:early|entry)[- ])\b(mid[- ]?level|mid[- ]?career|intermediate(?! care))\b/.test(t)) return 'mid';
  if (/\b(manager|supervisor|lead|foreman)\b/.test(t)) return 'mid';
  return 'unknown';
}

/** Does this posting belong in the chosen seniority view?
 *
 *  'unknown' ALWAYS passes. Most postings state no level, so treating unknown
 *  as "fails the filter" would hide the majority of the market behind a
 *  distinction the employer never drew - the same reason the server ORs
 *  unknown into every seniority query rather than filtering it out. */
export function matchesSeniority(j: WorkdayJob, view: string): boolean {
  if (!view || view === 'any') return true;
  const band = seniorityOf(j);
  if (!band || band === 'unknown') return true;
  const of = VIEW_OF_BAND[band] ?? 'mid';
  // The legacy single-select panels label 'senior' as "Senior+": it still
  // covers the staff view there.
  return of === view || (view === 'senior' && of === 'staff');
}

/** The view a posting belongs to, or 'unknown' when it states no level. */
export function seniorityViewOf(j: WorkdayJob): SeniorityLevel | 'unknown' {
  const band = seniorityOf(j);
  if (!band || band === 'unknown') return 'unknown';
  return (VIEW_OF_BAND[band] ?? 'mid') as SeniorityLevel;
}

/** The levels a board can be narrowed to. An empty list means every level. */
export type SeniorityLevel = Exclude<SeniorityView, 'any'>;
export const SENIORITY_LEVELS: readonly SeniorityLevel[] = ['intern', 'entry', 'mid', 'senior', 'staff'];

/** Does this posting belong in ANY of the chosen levels? `[]` = all levels.
 *  'unknown' always passes, for the reason `matchesSeniority` gives. */
export function matchesSeniorityLevels(j: WorkdayJob, levels: readonly string[]): boolean {
  if (!levels.length) return true;
  const band = seniorityOf(j);
  if (!band || band === 'unknown') return true;
  return levels.includes(VIEW_OF_BAND[band] ?? 'mid');
}

export const sameLevels = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((l, i) => l === b[i]);

/** Bucket a posted location string into a dropdown key. */
export function locationKeyOf(job: WorkdayJob): string {
  const loc = (job.location || '').trim();
  if (job.is_remote || /remote/i.test(loc)) return 'Remote';
  if (/location/i.test(loc)) return 'Multiple';
  const codeMatch = loc.toUpperCase().match(/(?:^|[\s,\-(])([A-Z]{2})(?:$|[\s,\-.)])/);
  if (codeMatch && STATE_CODES.has(codeMatch[1])) return codeMatch[1];
  const lower = loc.toLowerCase();
  for (const [name, code] of Object.entries(STATE_NAMES)) {
    if (lower.includes(name)) return code;
  }
  if (lower.includes('united states') || lower.includes('usa')) return 'US-wide';
  return loc ? 'Other' : 'US-wide';
}

/** Boundary defense: some source rows carry the role under `job_title` or
 *  `role` instead of `title`. Resolve to the first NON-EMPTY trimmed value
 *  (an empty-string title counts as missing) - backend also normalizes
 *  server-side; this is belt-and-braces. */
export function jobTitleOf(j: Pick<WorkdayJob, 'title' | 'job_title' | 'role'>): string {
  for (const t of [j.title, j.job_title, j.role]) {
    if (typeof t === 'string' && t.trim()) return t.trim();
  }
  return '';
}

/** Normalize a portal row into the `Job` shape `JobCard` renders. Portal rows
 *  carry a discrete sponsorship band (not the SponsorshipSignal object) - we
 *  surface the honest signal via visa flags instead of fabricating numbers. */
export function toJob(j: WorkdayJob, fallbackSource: string): Job {
  return {
    ...j,
    title: jobTitleOf(j),
    logo: j.logo ?? '',
    description: j.description ?? '',
    salary: j.salary ?? '',
    employment_type: j.employment_type ?? '',
    h1b_sponsor: j.h1b_sponsor ?? false,
    match_score: j.match_score ?? 0,
    matched_skills: j.matched_skills ?? [],
    missing_skills: j.missing_skills ?? [],
    source: j.source ?? j.ats ?? fallbackSource,
    sponsorship: null,
    visa_flags: j.sponsorship === 'likely'
      ? {
          sponsors_h1b: {
            value: true,
            evidence: j.sponsor_note
              || 'Recent H-1B filings appear in public disclosure data. A track record, not a guarantee.',
          },
        }
      : undefined,
  };
}

const norm = (s?: string) => (s || '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Marketplace boards (Jobgether on Lever, ...) stay in the feed but pin last. */
export function isMarketplaceListing(job: WorkdayJob): boolean {
  if ((job.board_kind || '').toLowerCase() === 'marketplace') return true;
  const tenant = (job.tenant || '').toLowerCase();
  const company = (job.company || '').toLowerCase();
  return tenant === 'jobgether' || company === 'jobgether';
}

/** The age a recency window judges a row by, or null when nothing is known.
 *
 *  A published date wins. An undated row (Rippling, JazzHR, iCIMS and Atlassian
 *  list none) is judged by when we first saw it live: that is a lower bound on
 *  its age, so a row first seen three days ago cannot be "Today". These rows
 *  used to pass EVERY window, which is how Today filled with postings from
 *  earlier days (reported 2026-10-21). Only a row with neither stays in. */
export function recencyAgeOf(j: Pick<WorkdayJob, 'days_ago' | 'first_seen_days_ago'>): number | null {
  if (j.days_ago != null) return j.days_ago;
  if (j.first_seen_days_ago != null) return j.first_seen_days_ago;
  return null;
}

export function inRecencyWindow(
  j: Pick<WorkdayJob, 'days_ago' | 'first_seen_days_ago'>,
  maxDays: number,
  minDays = 0,
): boolean {
  const age = recencyAgeOf(j);
  return age == null || (age >= minDays && age <= maxDays);
}

/** Query parameters that only say how someone ARRIVED at a posting. Anything
 *  else stays, because many boards address the job itself in the query
 *  (`gh_jid`, `ashby_jid`, `jobId`, Paycom's `clientkey`). */
const TRACKING_PARAMS = /^(utm_[a-z_]+|gh_src|lever-source|lever-origin|source|src|ref|referrer|trk|trackingid|refid|mode|oga|fbclid|gclid|mc_[a-z]+|jr_id|iis|iisn)$/i;

/** A fragment that addresses a job (JobDiva `#/jobs/33273835`, `#job=123`).
 *  Some portals route every requisition through ONE base URL and name the job
 *  only after `#`; dropping it made three different jobs one key, so applying
 *  to one marked all three applied. Kept only when it carries a 4+ digit id. */
const JOB_FRAGMENT = /(\d{4,})/;

/** One posting's original application link, normalised so the same posting
 *  reached through a tracking link or a re-issued card still compares equal.
 *  Returns '' when the link is missing or unparseable: an empty key never
 *  matches anything. */
export function applyUrlKey(url: string | null | undefined): string {
  if (!url) return '';
  let u: URL;
  try {
    u = new URL(String(url).trim());
  } catch {
    return '';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  const kept = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.test(k))
    .sort(([a], [b]) => a.localeCompare(b));
  const query = kept.length ? `?${new URLSearchParams(kept).toString()}` : '';
  const path = u.pathname.replace(/\/+$/, '').replace(/\/(apply|application)$/i, '');
  const frag = JOB_FRAGMENT.exec(u.hash || '');
  const fragment = frag ? `#job=${frag[1]}` : '';
  return `${u.hostname.toLowerCase().replace(/^www\./, '')}${path}${query}${fragment}`;
}

type ApplicationCard = { apply_link?: string | null };
// The same card passes through merge, visibility, reposts and ranking. Keep
// only its latest URL key. Discarding the card also releases the entry.
const applicationKeys = new WeakMap<ApplicationCard, { link: string; key: string }>();

export function cardApplyUrlKey(job: ApplicationCard): string {
  const link = job.apply_link;
  if (!link) {
    applicationKeys.delete(job);
    return '';
  }
  const cached = applicationKeys.get(job);
  if (cached?.link === link) return cached.key;
  const key = applyUrlKey(link);
  applicationKeys.set(job, { link, key });
  return key;
}

export function isAppliedPipelineStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return APPLIED_PIPELINE_STATUSES.has(String(status).toLowerCase());
}

/** Keep the winning row intact so its evidence, score and resume travel together. */
function isBetter(candidate: WorkdayJob, current: WorkdayJob): boolean {
  if (!!candidate.related_opportunity !== !!current.related_opportunity) return !candidate.related_opportunity;
  const cMarket = isMarketplaceListing(candidate);
  const curMarket = isMarketplaceListing(current);
  if (cMarket !== curMarket) return !cMarket;
  const preview = (job: WorkdayJob) => job.score_basis === 'title_only';
  if (preview(candidate) !== preview(current)) return !preview(candidate);
  const version = (job: WorkdayJob) => job.fit?.score_version || '';
  const delta = version(candidate).localeCompare(version(current), 'en', { numeric: true });
  if (delta) return delta > 0;
  const cScore = candidate.match_score ?? 0;
  const curScore = current.match_score ?? 0;
  if (cScore !== curScore) return cScore > curScore;
  return (candidate.description || '').length > (current.description || '').length;
}

export type SortJobsOptions = {
  /** When true for a row, that row sorts after all still-open roles. */
  isApplied?: (job: WorkdayJob) => boolean;
  /**
   * Best match only. True for a card the user has been shown on several
   * visits without acting on (`lib/boardImpressions`). It sorts after the
   * rest of ITS band and never below a lower band, so a strong match the user
   * keeps passing still sits above every good one.
   */
  isPassedOver?: (job: WorkdayJob) => boolean;
  /** Best match only. Prefer supported roles inside the current fit band. */
  isPreferred?: (job: WorkdayJob) => boolean;
  /** A confirmed specialty may precede a broader good match on Best match. */
  isTargetSpecialty?: (job: WorkdayJob) => boolean;
};

/** Age for "newest first": a published date, else first sighting; undated
 *  rows sort last. */
const ageForSort = (j: WorkdayJob) => recencyAgeOf(j) ?? Number.POSITIVE_INFINITY;

export type BoardSort = 'posted' | 'highest' | 'score';

// Explicit sorts keep the order the user chose across page boundaries.
// Day buckets follow the viewer's timezone. A date without a clock has
// no intraday ordering, so those ties fall back to the match score.
function orderedCards(jobs: WorkdayJob[], byScore: boolean) {
  const rows = jobs.map(job => {
    const raw = job.days_ago == null ? job.first_seen_at : job.date_posted;
    const time = raw && /T\d{2}:\d{2}/.test(raw) ? Date.parse(raw) : NaN;
    return { job, age: ageForSort(job), time: Number.isFinite(time) ? time : 0,
      score: isFitScored(job) ? (job.match_score ?? -1) : -1, seen: Number(job.days_ago == null) };
  });
  rows.sort((a, b) =>
    (byScore ? b.score - a.score : 0) ||
    a.age - b.age || a.seen - b.seen || b.time - a.time || b.score - a.score);
  return rows.map(row => row.job);
}

/** Stable Best match / Newest ordering for the merged multi-ATS feed.
 *
 *  Both modes keep the reachability tiers first: open first-party, open
 *  marketplace, applied first-party, applied marketplace, then the
 *  sponsorship-demoted copies of each.
 *
 *  Best match is then BANDS, newest first within a band - not a pure score
 *  sort. Pure score buried a 78 posted this morning under every 79 from last
 *  week; inside one band those two are the same verdict, and the newer one is
 *  the one still worth applying to. Within a band: passed-over cards last,
 *  then newest (undated last), then the higher score. */
export function sortJobsByMode(
  jobs: WorkdayJob[],
  sortBy: BoardSort | 'newest',
  opts?: SortJobsOptions,
): WorkdayJob[] {
  if (sortBy === 'posted' || sortBy === 'highest') return orderedCards(jobs, sortBy === 'highest');
  const appliedOf = opts?.isApplied ?? (() => false);
  // Tiers, most-reachable first. `sponsorship_demoted` is set by the server
  // only for a user who declared they need sponsorship, and only on rows the
  // employer is already known to sponsor rarely or to have refused - it is a
  // DEMOTION, never a filter, so the row stays one page down rather than
  // disappearing. Weighted above `applied` because a role you cannot take is
  // less use than one you already applied to.
  const pin = (j: WorkdayJob) =>
    (j.sponsorship_demoted ? 4 : 0) +
    (appliedOf(j) ? 2 : 0) +
    (isMarketplaceListing(j) ? 1 : 0);
  if (sortBy === 'newest') {
    const out = [...jobs];
    out.sort(
      (a, b) =>
        pin(a) - pin(b) ||
        (a.days_ago ?? 99) - (b.days_ago ?? 99) ||
        (b.match_score ?? 0) - (a.match_score ?? 0),
    );
    return diversifyByBoard(out);
  }
  const passedOf = opts?.isPassedOver ?? (() => false);
  // Keys are computed once per row: the board sorts up to ~3,000 cards.
  const keyed = jobs.map((job) => {
    const band = fitBandRankOf(job);
    const preferred = opts?.isPreferred?.(job) ? 1 : 0;
    const passed = passedOf(job) ? 1 : 0;
    // Keep strong matches first. Only a supported possible match can move
    // into the good group, behind preferred good matches. Never change scores.
    const group = band === 2 && preferred && !passed && opts?.isTargetSpecialty?.(job) ? 1 : band;
    return { job, pin: pin(job), band, group, passed, preferred,
      age: ageForSort(job), score: job.match_score ?? 0 };
  });
  keyed.sort((a, b) => {
    if (a.pin !== b.pin) return a.pin - b.pin;
    if (a.group !== b.group) return a.group - b.group;
    if (a.passed !== b.passed) return a.passed - b.passed;
    if (a.preferred !== b.preferred) return b.preferred - a.preferred;
    if (a.band !== b.band) return a.band - b.band;
    if (a.age !== b.age) return a.age < b.age ? -1 : 1;
    return b.score - a.score;
  });
  return diversifyByBoard(keyed.map((k) => k.job));
}

/** How many rows one board may hold per rendered page before the rest are
 *  pushed back. Ordering only - nothing is dropped. */
const BOARD_PAGE_CAP = 3;
/**
 * The page size the feed renders at. **This MUST equal the page size the
 * panel actually paginates with** (`CombinedJobsPanel`), which is why both
 * now import this one constant instead of declaring their own.
 *
 * They disagreed: diversity grouped rows into pages of 20 while the panel
 * rendered 24. A cap of 3 per 20 means visible page one held all of diversity
 * page one (3 RTX) plus the first four rows of diversity page two (up to 3
 * more) - so a cap of three put SIX RTX cards on page one. Measured on a live
 * F1-OPT account whose feed showed exactly that: 6 of the first 24 cards were
 * RTX, on one Workday tenant holding 1,465 active postings.
 *
 * The cap was never broken; it was being applied on a different page boundary
 * than the one the user sees, which is indistinguishable from broken.
 */
export const JOB_FEED_PAGE_SIZE = 24;
const BOARD_PAGE_SIZE = JOB_FEED_PAGE_SIZE;
/** Only the head is reordered; past this the list keeps pure sort order. */
const BOARD_DIVERSITY_DEPTH = 250;

/**
 * The board a row came from: `ats:tenant`, falling back to the company name.
 *
 * Deliberately NOT `company`. JPMorgan's Oracle instance serves three CX
 * sites under ONE tenant (`jpmc`) and stamps its postings with three
 * different names - "JPMorgan Chase", "NUTMEG CONTAINER CORPORATION" and
 * "CHASE FAMILY LIMITED PARTNERSHIP NO. 5". Those are legal entities, not
 * employers; keyed on the name they read as three companies. This is the same
 * key the tech feed's `_diversify_employers` uses, for the same measured
 * reason.
 */
function boardKey(j: WorkdayJob): string {
  const ats = (j.ats ?? '').trim().toLowerCase();
  const tenant = (j.tenant ?? '').trim().toLowerCase();
  return ats && tenant ? `${ats}:${tenant}` : (j.company ?? '').trim().toLowerCase();
}

/**
 * Reorder so one board cannot monopolise the first pages.
 *
 * The tech feed has had this since it shipped; these tab feeds never did, and
 * they are the surface most users are actually on. Measured live for one
 * account: 15 of the first 20 cards were JPMorgan's `jpmc` tenant under its
 * three names, and the first Amazon requisition - a genuine match, scored 84 -
 * sat at rank 47. The user reported it as "Amazon shows while the search runs,
 * then goes down when it completes", which is exactly what interleaving a
 * second source into a single-board-dominated list looks like.
 *
 * ORDERING only: `match_score` is untouched and nothing is removed, so a
 * board's fourth-best role lands on the next page rather than disappearing.
 * Stable - within a board, relative order is preserved exactly.
 */
export function diversifyByBoard(rows: WorkdayJob[]): WorkdayJob[] {
  if (rows.length <= BOARD_PAGE_SIZE) return rows;
  const head = rows.slice(0, BOARD_DIVERSITY_DEPTH);
  const tail = rows.slice(BOARD_DIVERSITY_DEPTH);

  // Fill one page at a time: walk what is left IN RANKED ORDER and take the
  // first `BOARD_PAGE_SIZE` rows that keep every board at or under the cap.
  // Anything skipped stays queued, in order, and gets first refusal on the
  // next page.
  //
  // The first version of this dealt rows round-robin - three from each board
  // in turn - which capped the boards correctly and destroyed the ordering
  // doing it. Sorted by Best match the page read 98, 98, 97, 94, 91, 80, 91,
  // 81, 90, 77: every time the deal moved to the next board it dropped to
  // that board's top row, whatever it scored. A feed sorted by score has to
  // descend, or the sort control is not telling the truth.
  const out: WorkdayJob[] = [];
  let pending = head;
  while (pending.length) {
    const used = new Map<string, number>();
    const page: WorkdayJob[] = [];
    let held: WorkdayJob[] = [];
    for (const row of pending) {
      if (page.length >= BOARD_PAGE_SIZE) {
        held.push(row);
        continue;
      }
      const key = boardKey(row);
      if (key && (used.get(key) ?? 0) >= BOARD_PAGE_CAP) {
        held.push(row);
        continue;
      }
      used.set(key, (used.get(key) ?? 0) + 1);
      page.push(row);
    }
    // Top up a short page from what was held back. The cap is best-effort,
    // not a quota: when the remaining rows genuinely ARE one board there is
    // no diversity to be had, and emitting a four-row page would shift every
    // later page boundary while showing the user less.
    if (page.length < BOARD_PAGE_SIZE && held.length) {
      const take = BOARD_PAGE_SIZE - page.length;
      page.push(...held.slice(0, take));
      held = held.slice(take);
    }
    if (!page.length) {
      out.push(...held);
      break;
    }
    out.push(...page);
    pending = held;
  }
  return [...out, ...tail];
}

/**
 * Merge + dedupe the streamed results of all three catalogs into one ranked
 * feed. Identical titles in one city can be different requisitions at
 * different levels. Use a tracking-free application link to distinguish
 * them and leave possible reposts for the filtered view.
 */
export function mergeJobs(...lists: WorkdayJob[][]): WorkdayJob[] {
  const map = new Map<string, WorkdayJob>();
  for (const list of lists) {
    for (const j of list) {
      const composite = `${j.canonical_employer_id || norm(j.company)}::${norm(jobTitleOf(j))}::${norm(j.location)}`;
      const link = cardApplyUrlKey(j);
      const key = link && composite !== '::::' ? `${composite}::${link}` : j.job_id;
      const existing = map.get(key);
      if (!existing || isBetter(j, existing)) map.set(key, j);
    }
  }
  return sortJobsByMode([...map.values()], 'newest');
}
