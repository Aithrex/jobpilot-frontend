import { inPlace, type PlaceSelection } from '@/lib/places';
import type { CompanyType, WorkdayJob, WorkdayRecency } from '@/types/jobs';
import {
  cardApplyUrlKey,
  inRecencyWindow,
  jobTitleOf,
  isAppliedPipelineStatus,
  matchesSeniorityLevels,
  RECENCY_OPTIONS,
  seniorityViewOf,
  SENIORITY_LEVELS,
  sortJobsByMode,
  type BoardSort,
  type SeniorityLevel,
} from '@/lib/careerJobs';
import { fitBandOf, isFitScored, isWeakerFit } from '@/components/job-search/fitBands';
import { isHiddenJob } from '@/lib/hiddenJobs';

// As in inventory_feed.title_phrases, ignore level markers (already filtered)
// and never use a generic noun such as "Engineer" as a discipline.
const genericRole = /^(engineer|developer|analyst|manager|scientist|specialist|consultant|architect|administrator|intern)$/;
function rolePhrase(title: string): string {
  return title.toLowerCase()
    .replace(/\b(front|back)[ -]+end\b/g, '$1end')
    .replace(/\bfull[ -]+stack\b/g, 'fullstack')
    .replace(/\b(sr|senior|jr|junior|lead|principal|staff|associate|entry|level|i{1,3}|iv|[1-4])\b/g, ' ')
    .replace(/[^a-z0-9+#]+/g, ' ').trim()
    .replace(/\b(?:sde|software (?:dev(?:elopment)? engineer|developer))\b/g, 'software engineer')
    .replace(/\b(backend|frontend|fullstack) (?:developer|engineer)\b/g, '$1 software engineer');
}

function searchText(value: string): string {
  return value.toLowerCase()
    .replace(/\b(front|back)[ -]+end\b/g, '$1end')
    .replace(/\bfull[ -]+stack\b/g, 'fullstack')
    .replace(/[-–—/]+/g, ' ');
}

function rolePreference(titles: readonly string[]) {
  const phrases = titles.map(rolePhrase).filter(t => t && !genericRole.test(t));
  const power = phrases.some(t => /\b(?:power systems?|power engineer|substation|grid engineer)\b/.test(t));
  const controls = phrases.some(t => /\bcontrols? engineer\b/.test(t));
  const fire = phrases.some(t => /\bfire protection\b/.test(t));
  const relevant = (job: WorkdayJob, includeSpecialty = false) => {
    const alignment = job.fit?.role_alignment;
    if (job.score_basis === 'title_only' || job.fit?.eligibility === 'ineligible' ||
        job.fit?.eligibility === 'not_scored' || alignment?.cross_domain || alignment?.tier === 'unrelated') return false;
    const band = fitBandOf(job).key;
    if (band !== 'possible' && band !== 'good' && band !== 'strong') return false;
    // A protection engineer on a power grid works on relays. The shorter
    // phrase also appears verbatim in unrelated fire safety titles.
    if (includeSpecialty && power && !fire && /\bfire[ -]protection\b/i.test(jobTitleOf(job))) return false;
    // fit_score uses adjacent_specialty for a shared named specialty in
    // legacy families (such as HR systems). Other adjacent roles can differ.
    if (includeSpecialty && (alignment?.tier === 'exact_specialty' ||
        (alignment?.tier === 'adjacent_specialty' && alignment.source === 'legacy_families'))) return true;
    if (!phrases.length) return alignment?.tier === 'exact_specialty' || alignment?.tier === 'same_family';
    const title = ' ' + rolePhrase(jobTitleOf(job)) + ' ';
    if (includeSpecialty && power && alignment && ['same_family', 'adjacent_family'].includes(alignment.tier ?? '') &&
        /\bengineer\b/.test(title) && !/\b(?:software|cloud|data|site reliability|network|sales)\b/.test(title)) {
      if (/\b(?:electric(?:al)? (?:distribution|transmission)|power (?:station|generation|grid|transmission|distribution)|substation)\b/.test(title)) return true;
      // Test I&C before normalization removes the Roman level marker I.
      if (controls && (/\bi\s*&\s*c\b/i.test(jobTitleOf(job)) || /\binstrumentation (?:and )?controls?\b/.test(title))) return true;
    }
    return phrases.some(phrase => title.includes(' ' + phrase + ' '));
  };
  return {
    relevant: (job: WorkdayJob) => relevant(job),
    isPreferred: (job: WorkdayJob) => phrases.length > 0 && !job.related_opportunity && relevant(job, true),
    // A broad engineering family also covers civil, mechanical and manufacturing.
    // Require the actual specialty verdict and a utility title before reordering.
    isTargetSpecialty: power ? (job: WorkdayJob) => {
      const alignment = job.fit?.role_alignment;
      if (job.fit?.eligibility !== 'eligible' || alignment?.tier !== 'adjacent_specialty' ||
          alignment.source !== 'legacy_families') return false;
      const title = jobTitleOf(job);
      return /\b(?:electrical|electric distribution|grid resilience|transmission line|substation|i\s*&\s*c|power systems?)\b/i.test(title) &&
        !/\b(?:civil|structural|mechanical|fire protection|software|sales|network) engineer/i.test(title);
    } : undefined,
  };
}

// Some employers publish a Workday requisition again on their own careers
// site. Match only the two known URL formats, with matching employer, tenant,
// full title and requisition number. Keep ambiguous groups separate.
function markEmployerMirrors(rows: WorkdayJob[], copies: Map<WorkdayJob, string>) {
  // A syndicated board can spell the same location differently. Require a
  // job-specific link, never a shared careers landing page. Do this here so
  // either copy can still pass the viewer's location and experience filters.
  const requisitions = new Map<string, WorkdayJob[]>();
  const groups = new Map<string, { wd: WorkdayJob[]; web: WorkdayJob[] }>();
  for (const job of rows) {
    const link = job.apply_link ?? '';
    if (job.company && jobTitleOf(job) && (link.includes('myworkdayjobs.com/') || link.includes('gh_jid='))) {
      const url = cardApplyUrlKey(job);
      if (/^[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com\/[^?#]+\/job\/[^?#]+_[a-z-]*\d{6,}(?:$|\?)/i.test(url) ||
          /[?&]gh_jid=\d{6,}(?:&|$)/.test(url)) {
        const key = JSON.stringify(['requisition', url, companyNameKey(job), jobTitleOf(job).trim().toLowerCase()]);
        const matches = requisitions.get(key);
        if (matches) matches.push(job);
        else requisitions.set(key, [job]);
      }
    }
    if (!job.tenant || !job.company || !jobTitleOf(job) || !link.includes('/job/')) continue;
    const wd = /^https:\/\/([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com\/[^?#]+\/job\/[^?#]+_(\d{6,})\/?$/i.exec(link);
    const match = wd ?? /^https:\/\/(?:jobs|careers)\.([a-z0-9-]+)\.com\/[^?#]+\/job\/(\d{6,})\/?$/i.exec(link);
    if (!match || match[1].toLowerCase() !== job.tenant.toLowerCase()) continue;
    const key = JSON.stringify(['mirror', job.tenant, job.company.trim().toLowerCase(),
      jobTitleOf(job).trim().toLowerCase(), match[2]]);
    const group = groups.get(key) ?? { wd: [], web: [] };
    if (wd) group.wd.push(job);
    else group.web.push(job);
    groups.set(key, group);
  }
  for (const [key, matches] of requisitions) {
    if (matches.length < 2) continue;
    const owners = new Set(matches.map(job => job.canonical_employer_id).filter(Boolean));
    if (owners.size > 1) continue;
    for (const job of matches) copies.set(job, key);
  }
  for (const [key, { wd, web }] of groups) {
    if (wd.length !== 1 || web.length !== 1 || copies.has(wd[0]) || copies.has(web[0])) continue;
    const a = wd[0].canonical_employer_id;
    const b = web[0].canonical_employer_id;
    if (a && b && a !== b) continue;
    copies.set(wd[0], key);
    copies.set(web[0], key);
  }
}

function openingDate(today: WorkdayJob[], week: WorkdayJob[], month: WorkdayJob[], relevant: (job: WorkdayJob) => boolean): WorkdayRecency {
  if (!today.length) {
    if (week.length) return '7d';
    return month.some(relevant) ? '30d' : 'today';
  }
  // The merged board can have today's matches from career pages while
  // every relevant Workday posting is further down the week.
  const isWorkday = (job: WorkdayJob) =>
    job.source?.toLowerCase() === 'workday' || job.ats?.toLowerCase() === 'workday';
  const todayMatches = today.filter(relevant);
  if (!todayMatches.length) return week.some(relevant) ? '7d' : 'today';
  return !todayMatches.some(isWorkday) && week.some(job => isWorkday(job) && relevant(job))
    ? '7d' : 'today';
}

export interface ForYouFilters {
  recency: WorkdayRecency;
  /** Titles used to build this board, supplied while choosing the initial date. */
  preferredTitles?: readonly string[];
  search: string;
  seniorityLevels: SeniorityLevel[];
  /** Estimates count as unknown. Include them by default. */
  includeUnknown?: boolean;
  /** Only the personalized default may include higher titles with an attainable minimum. */
  includeAttainable?: boolean;
  minScore: number;
  sponsorFilter: 'all' | 'friendly' | 'proven';
  showApplied: boolean;
  sortBy: BoardSort;
  hiddenJobIds: Set<string>;
  getJobStatus: (jobId: string, applyLink?: string, urlKey?: string) => string | null;
  /** Show weak and unlikely matches too. Default (false/absent): folded away,
   *  except the cards `foldedWeakerMatches` always keeps. */
  showWeaker?: boolean;
  showRelated?: boolean;
  /** End of the user's previous visit (ISO UTC), or null when unknown. */
  seenThrough?: string | null;
  /** Only cards new since the previous visit. Ignored without `seenThrough`. */
  newOnly?: boolean;
  /** Cards passed over on several visits (`lib/boardImpressions`). */
  isPassedOver?: (job: WorkdayJob) => boolean;
  /** Companies the board is narrowed to (`companyKeyOf`). Empty = all. */
  companies?: ReadonlySet<string>;
  /** Where the seeker wants to work. Applied here, not by the server: the
   *  stored board covers the whole country (src/lib/places.ts). */
  place?: PlaceSelection;
  /** Fold likely reposts (same company + title + city) under their first card. */
  collapseReposts?: boolean;
}

/** One company on the board, for the grouped company checklist. */
export interface CompanyFacet {
  key: string;
  name: string;
  type: CompanyType;
  basis: string;
  count: number;
}

function companyNameKey(job: Pick<WorkdayJob, 'company'>): string {
  return (job.company || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Prefer proven board ownership. Older and live-crawled cards only have a name. */
export function companyKeyOf(job: Pick<WorkdayJob, 'company' | 'canonical_employer_id'>): string {
  return job.canonical_employer_id || companyNameKey(job);
}

/** A card the board folds under an earlier card as a likely repost. */
export function isFoldedRepost(job: Pick<WorkdayJob, 'possible_duplicate_of'>): boolean {
  return !!job.possible_duplicate_of;
}

/** Keep up to this many scored rows without an explicit conflict. */
export const ALWAYS_KEEP_TOP_MATCHES = 20;

/** New since the previous visit: first seen by the crawler after it ended.
 *  Unknown on either side means not new - never a guess. */
export function isNewSince(job: Pick<WorkdayJob, 'first_seen_at'>, seenThrough: string | null | undefined): boolean {
  if (!seenThrough || !job.first_seen_at) return false;
  const seen = Date.parse(job.first_seen_at);
  const through = Date.parse(seenThrough);
  return Number.isFinite(seen) && Number.isFinite(through) && seen > through;
}

/**
 * The rows of `rows` the board folds away as weaker matches.
 *
 * Explicit conflicts are always folded, including in a thin feed.
 * Other weak or unlikely verdicts are folded UNLESS:
 *  - its score is provisional (`score_basis: 'title_only'`): the description
 *    has not been read, so the low number is not yet the verdict;
 *  - it is one of the user's top `ALWAYS_KEEP_TOP_MATCHES` real verdicts in
 *    `rows` and its role or specialty supports showing it on the personalized board.
 * An unscored row is never folded: there is nothing to judge it by.
 */
export function foldedWeakerMatches(rows: readonly WorkdayJob[], preferredTitles: readonly string[] = []): Set<WorkdayJob> {
  const phrases = preferredTitles.map(rolePhrase).filter(t => t && !genericRole.test(t));
  const conflicts = new Set(rows.filter(job => {
    if (!isFitScored(job)) return false;
    const alignment = job.fit?.role_alignment;
    // A sparse board must not fill its top 20 with a different occupation.
    // For weak verdicts, keep a requested role or a close specialty with
    // matching skills. Preserve unscored, provisional and legacy rows.
    if (job.fit && job.score_basis !== 'title_only' && isWeakerFit(job)) {
      if (alignment?.tier === 'unrelated') return true;
      if (phrases.length) {
        if (fitBandOf(job).key === 'unlikely') return true;
        const title = ' ' + rolePhrase(jobTitleOf(job)) + ' ';
        const preferred = phrases.some(phrase => title.includes(' ' + phrase + ' '));
        const related = alignment?.tier === 'exact_specialty' || alignment?.tier === 'adjacent_specialty';
        if (!preferred && !(related && job.matched_skills?.length)) return true;
      }
    }
    return job.fit?.eligibility === 'ineligible' ||
      (alignment?.tier === 'unrelated' && alignment.cross_domain) ||
      job.fit?.hard_constraints?.some(c =>
        typeof c === 'object' && c?.type === 'occupation_evidence' && c.status === 'missing');
  }));
  const candidates = rows.filter(job => isWeakerFit(job) && job.score_basis !== 'title_only');
  if (!candidates.length) return conflicts;
  const top = new Set(
    rows
      .filter(job => isFitScored(job) && !conflicts.has(job))
      .sort((a, b) => (b.match_score ?? 0) - (a.match_score ?? 0))
      .slice(0, ALWAYS_KEEP_TOP_MATCHES),
  );
  for (const job of candidates) if (!top.has(job)) conflicts.add(job);
  return conflicts;
}

/** One population for For you, its facets, and Home's preview. Each facet
 * omits only its own filter, so its count describes the result of choosing it.
 * Every count is of what the board would SHOW: weaker matches folded away
 * under the current toggle are not counted. */
export function selectForYouJobs(jobs: WorkdayJob[], filters: ForYouFilters) {
  const { recency, search, seniorityLevels, minScore, sponsorFilter, showApplied, sortBy,
    hiddenJobIds, getJobStatus, showWeaker = false, seenThrough = null, isPassedOver,
    companies, collapseReposts = false, place, includeUnknown = true } = filters;
  const { relevant, isPreferred, isTargetSpecialty } = rolePreference(filters.preferredTitles ?? []);
  const newOnly = !!filters.newOnly && !!seenThrough;
  const recencyWindow = RECENCY_OPTIONS.find((option) => option.key === recency) ?? RECENCY_OPTIONS[0];
  // Postel: a pasted 'data   analyst' or a stray double space still matches.
  const words = searchText(search).split(/\s+/).filter(Boolean);
  const matchesSearch = (job: WorkdayJob) => {
    if (!words.length) return true;
    const text = searchText(jobTitleOf(job) + ' ' + (job.company || ''));
    return words.every(word => text.includes(word));
  };
  const isApplied = (job: WorkdayJob) =>
    isAppliedPipelineStatus(getJobStatus(job.job_id, job.apply_link, cardApplyUrlKey(job)));
  const isNew = (job: WorkdayJob) => isNewSince(job, seenThrough);
  // Every filter but the company one, so the company checklist can count
  // what choosing a company would show.
  // Always on: the stored board holds every country, so even the default
  // (United States) is a filter here.
  const placeOn = !!place;
  const beforeCompany = jobs.filter((job) =>
    (!job.related_opportunity || filters.showRelated) &&
    (!placeOn || inPlace(job, place!)) &&
    matchesSearch(job) &&
    (!minScore || (job.match_score ?? 0) >= minScore) &&
    (sponsorFilter !== 'friendly' || job.sponsorship !== 'refused') &&
    (sponsorFilter !== 'proven' || job.sponsorship === 'likely') &&
    !isHiddenJob(hiddenJobIds, job) &&
    (showApplied || !isApplied(job)),
  );
  const atLevel = (job: WorkdayJob, levels = seniorityLevels) =>
    (includeUnknown || seniorityViewOf(job) !== 'unknown') && (
      matchesSeniorityLevels(job, levels) ||
      (filters.includeAttainable && job.posted_seniority === 'senior' &&
        typeof job.experience_minimum === 'number' && (job.seniority === 'mid' || job.seniority === 'entry') &&
        levels.includes(job.seniority))
    );
  const companyFilterOn = !!companies && companies.size > 0;
  // Existing browser preferences were saved by display name. Keep them
  // selected and removable until the user clears the old selection.
  const facetKey = (job: WorkdayJob) => {
    const name = companyNameKey(job);
    return companies?.has(name) ? name : companyKeyOf(job);
  };
  const eligible = companyFilterOn
    ? beforeCompany.filter((job) => companies!.has(facetKey(job)))
    : beforeCompany;

  // A shared JD can be a template for multiple open requisitions. Group
  // only within an employer and a known, tracking-free application link.
  const copies = new Map<WorkdayJob, string>();
  const order = new Map<WorkdayJob, number>();
  if (collapseReposts) {
    const seen = new Map<string, WorkdayJob>();
    for (const job of beforeCompany) {
      if (!job.description_fingerprint || !job.location || job.location === 'Not specified' ||
          !jobTitleOf(job) || job.score_basis === 'title_only') continue;
      const employer = companyKeyOf(job);
      const link = cardApplyUrlKey(job);
      if (!employer || !link) continue;
      const key = JSON.stringify([employer, link, job.description_fingerprint, jobTitleOf(job), job.location, job.country_code]);
      const other = seen.get(key);
      if (!other) seen.set(key, job);
      else {
        copies.set(other, key);
        copies.set(job, key);
      }
    }
    markEmployerMirrors(beforeCompany, copies);
    sortJobsByMode([...copies.keys()], sortBy, { isApplied, isPassedOver, isPreferred, isTargetSpecialty }).forEach((job, i) => order.set(job, i));
  }
  const foldReposts = (rows: WorkdayJob[]) => {
    const repostCounts = new Map<string, number>();
    if (!collapseReposts || (!copies.size && !rows.some(isFoldedRepost))) return { shown: rows, repostCounts };
    const present = new Map(rows.map(job => [job.job_id, job]));
    const originals = rows.filter(job => {
      const parent = job.possible_duplicate_of;
      if (!parent) return true;
      const original = present.get(parent);
      if (!original || companyKeyOf(original) !== companyKeyOf(job)) return true;
      // Employer, city and title can be identical across separate requisitions.
      // Keep a confirmed match with its own application destination.
      const link = cardApplyUrlKey(job);
      const other = cardApplyUrlKey(original);
      if (link && other && link !== other) return true;
      repostCounts.set(parent, (repostCounts.get(parent) ?? 0) + 1);
      return false;
    });
    if (!copies.size) return { shown: originals, repostCounts };
    const best = new Map<string, WorkdayJob>();
    for (const job of originals) {
      const key = copies.get(job);
      if (!key) continue;
      const other = best.get(key);
      if (!other || order.get(job)! < order.get(other)!) best.set(key, job);
    }
    const shown = originals.filter(job => {
      const key = copies.get(job);
      const primary = key && best.get(key);
      if (!primary || primary === job) return true;
      const total = (repostCounts.get(primary.job_id) ?? 0) + 1 + (repostCounts.get(job.job_id) ?? 0);
      repostCounts.set(primary.job_id, total);
      repostCounts.delete(job.job_id);
      return false;
    });
    return { shown, repostCounts };
  };

  /** What the board shows of `rows`, which already pass every other filter. */
  const show = (rows: WorkdayJob[]) => {
    // Optional opportunities should never displace a regular top match.
    const folded = foldedWeakerMatches(rows.filter(job => !job.related_opportunity), filters.preferredTitles);
    if (filters.showRelated) {
      const related = rows.filter(job => job.related_opportunity);
      for (const job of foldedWeakerMatches(related, filters.preferredTitles)) folded.add(job);
    }
    const unfolded = showWeaker || !folded.size ? rows : rows.filter((job) => !folded.has(job));
    // Fold only under a visible original. Its level, date or score may
    // have excluded it even though this copy is eligible.
    const visible = newOnly ? unfolded.filter(isNew) : unfolded;
    const { shown, repostCounts } = foldReposts(visible);
    return { shown, repostCounts, unfolded, weakerCount: folded.size, repostsFolded: visible.length - shown.length };
  };

  const recencyCounts = Object.fromEntries(RECENCY_OPTIONS.map(({ key }) => [key, 0])) as
    Record<WorkdayRecency, number>;
  const leveled = eligible.filter((job) => atLevel(job));
  let current = show([]);
  let today: WorkdayJob[] = [];
  let week: WorkdayJob[] = [];
  let month: WorkdayJob[] = [];
  for (const option of RECENCY_OPTIONS) {
    const result = show(leveled.filter((job) => inRecencyWindow(job, option.maxDays, option.minDays)));
    recencyCounts[option.key] = result.shown.length;
    if (option.key === 'today') today = result.shown;
    if (option.key === '7d') week = result.shown;
    if (option.key === '30d') month = result.shown;
    if (option.key === recencyWindow.key) current = result;
  }

  // Levels: a selected level (and "no level stated") is counted off the list
  // itself, so the breakdown always adds up to the total. An unselected level
  // is counted as if it were added, which is what choosing it would show.
  const levelCounts: Record<SeniorityLevel | 'unknown', number> = {
    intern: 0, entry: 0, mid: 0, senior: 0, staff: 0, unknown: 0,
  };
  for (const job of current.shown) levelCounts[seniorityViewOf(job)] += 1;
  const inWindow = eligible.filter((job) => inRecencyWindow(job, recencyWindow.maxDays, recencyWindow.minDays));
  for (const level of SENIORITY_LEVELS) {
    if (!seniorityLevels.length || seniorityLevels.includes(level)) continue;
    const widened = [...seniorityLevels, level];
    const { shown } = show(inWindow.filter((job) => atLevel(job, widened)));
    levelCounts[level] = shown.filter((job) => seniorityViewOf(job) === level).length;
  }

  if (!includeUnknown) {
    const { shown } = show(inWindow.filter((job) => matchesSeniorityLevels(job, seniorityLevels)));
    levelCounts.unknown = shown.filter((job) => seniorityViewOf(job) === 'unknown').length;
  }

  // The company checklist: every company in this window at these levels,
  // counted as the board would show it, whatever companies are ticked.
  const facetRows = companyFilterOn
    ? show(beforeCompany.filter((job) =>
      atLevel(job)
      && inRecencyWindow(job, recencyWindow.maxDays, recencyWindow.minDays))).shown
    : current.shown;
  const byCompany = new Map<string, CompanyFacet>();
  for (const job of facetRows) {
    const key = facetKey(job);
    if (!key) continue;
    const prev = byCompany.get(key);
    if (prev) prev.count += 1;
    else {
      byCompany.set(key, {
        key,
        name: (job.company || '').trim(),
        type: job.company_type?.type ?? 'unknown',
        basis: job.company_type?.basis ?? '',
        count: 1,
      });
    }
  }
  // A ticked company the window no longer holds stays listed (at 0), so it
  // can always be unticked.
  for (const key of companies ?? []) {
    if (byCompany.has(key)) continue;
    const name = /^emp_[0-9a-f]{12}$/i.test(key)
      ? jobs.find(job => job.canonical_employer_id === key)?.company || 'Unavailable company'
      : key;
    byCompany.set(key, { key, name, type: 'unknown', basis: '', count: 0 });
  }
  const companyFacets = [...byCompany.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    visibleJobs: sortJobsByMode(current.shown, sortBy, { isApplied, isPassedOver, isPreferred, isTargetSpecialty }),
    /** Every company in the window with its type and card count. */
    companyFacets,
    /** Likely reposts folded under their first card (0 when not folding). */
    repostsFolded: current.repostsFolded,
    repostCounts: current.repostCounts,
    recencyCounts,
    initialRecency: openingDate(today, week, month, relevant),
    levelCounts,
    attainableCount: seniorityLevels.length && !seniorityLevels.includes('senior')
      ? current.shown.filter(job => job.posted_seniority === 'senior').length : 0,
    /** Weaker matches in this window: folded away now, or shown because the
     *  user asked. Drives "N weaker matches hidden. Show them". */
    weakerMatchCount: current.weakerCount,
    /** Cards new since the previous visit in this window (0 when unknown). */
    newCount: seenThrough ? foldReposts(current.unfolded.filter(isNew)).shown.length : 0,
  };
}
