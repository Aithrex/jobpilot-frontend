import { describe, expect, test, vi } from 'vitest';
import { selectForYouJobs, type ForYouFilters } from '@/lib/forYouSelection';
import { applyUrlKey, mergeJobs } from '@/lib/careerJobs';
import type { WorkdayJob } from '@/types/jobs';

const row = (id: string, over: Partial<WorkdayJob> = {}): WorkdayJob => ({
  job_id: id, title: 'Software Engineer', company: 'Acme', seniority: 'entry',
  days_ago: 0, match_score: 80, apply_link: `https://example.com/jobs/${id}`, ...over,
} as WorkdayJob);
const filters = (over: Partial<ForYouFilters> = {}): ForYouFilters => ({
  recency: 'today', search: '', seniorityLevels: ['entry', 'mid'], minScore: 0,
  sponsorFilter: 'friendly', showApplied: false, sortBy: 'score', hiddenJobIds: new Set(),
  getJobStatus: () => null, ...over,
});

describe('For you selection and facet counts', () => {
  test('merge, visibility, applied status and repost checks reuse each unchanged application key', () => {
    const cards = Array.from({ length: 100 }, (_, i) => Object.freeze(row(String(i), {
      location: 'Houston, TX', description_fingerprint: 'standard',
      apply_link: `https://example.com/jobs/${i}?utm_source=feed`,
    })));
    const OriginalURL = URL;
    let reads = 0;
    vi.stubGlobal('URL', class extends OriginalURL {
      constructor(input: string) {
        super(input);
        reads++;
      }
    });
    try {
      const jobs = mergeJobs(cards);
      const opts = filters({
        hiddenJobIds: new Set(['url:example.com/jobs/1']), collapseReposts: true,
        getJobStatus: (_id, link, key) => (key ?? applyUrlKey(link)) === 'example.com/jobs/2' ? 'applied' : null,
      });
      for (const recency of ['today', '7d', '30d'] as const) {
        const visible = selectForYouJobs(jobs, { ...opts, recency }).visibleJobs;
        expect(visible).toHaveLength(98);
        expect(visible.some(job => ['1', '2'].includes(job.job_id))).toBe(false);
      }
      expect(reads).toBe(cards.length);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('a reissued card or changed link never inherits the previous URL decision', () => {
    const original = row('x');
    const opts = filters({ hiddenJobIds: new Set(['url:example.com/jobs/x']) });
    const visible = (job: WorkdayJob) => selectForYouJobs([job], opts).visibleJobs;
    expect(visible(original)).toHaveLength(0);
    expect(visible(row('x', { apply_link: 'https://example.com/jobs/y' }))).toHaveLength(1);
    original.apply_link = 'https://example.com/jobs/z';
    expect(visible(original)).toHaveLength(1);
    original.apply_link = 'https://example.com/jobs/x?utm_source=other';
    expect(visible(original)).toHaveLength(0);
    original.apply_link = '';
    expect(visible(original)).toHaveLength(1);
  });

  test('related opportunities are separate from weaker matches and obey ordinary filters', () => {
    const jobs = [row('normal', { days_ago: 2 }), row('other', { related_opportunity: true, company: 'Other' }),
      row('refusal', { related_opportunity: true, sponsorship: 'refused' }),
      row('hidden', { related_opportunity: true }), row('applied', { related_opportunity: true }),
      row('senior', { related_opportunity: true, seniority: 'senior' })];
    const prefs = filters({ showWeaker: true, hiddenJobIds: new Set(['hidden']),
      getJobStatus: id => id === 'applied' ? 'applied' : null });
    const defaults = selectForYouJobs(jobs, prefs);
    expect(defaults.visibleJobs).toEqual([]);
    expect(defaults.recencyCounts['7d']).toBe(1);
    expect(defaults.companyFacets).toEqual([]);
    const on = selectForYouJobs(jobs, { ...prefs, showRelated: true, showWeaker: false });
    expect(on.visibleJobs.map(j => j.job_id)).toEqual(['other']);
    expect(on.recencyCounts['7d']).toBe(2);
    expect(selectForYouJobs(jobs, { ...prefs, showRelated: true, minScore: 90 }).visibleJobs).toEqual([]);
  });

  test('search matches all words across company and role, including spelling variants', () => {
    const jobs = [row('match', { title: 'Back-end Software Engineer' }),
      row('company', { title: 'Backend Software Engineer', company: 'Other' }),
      row('title', { title: 'Frontend Engineer' })];
    const result = selectForYouJobs(jobs, filters({ search: 'acme   backend engineer' }));
    expect(result.visibleJobs.map(j => j.job_id)).toEqual(['match']);
    expect(result.recencyCounts.today).toBe(1);
  });

  test('19 today jobs yield the same 3 roles in the active count and listing', () => {
    const jobs = [
      ...Array.from({ length: 12 }, (_, i) => row(`senior-${i}`, { seniority: 'senior' })),
      row('hidden'), row('applied'), row('no-sponsor', { sponsorship: 'refused' }),
      row('low-score', { match_score: 10 }), row('one'), row('two'), row('three'),
    ];
    const result = selectForYouJobs(jobs, filters({
      minScore: 60, hiddenJobIds: new Set(['hidden']),
      getJobStatus: (id) => id === 'applied' ? 'applied' : null,
    }));
    expect(jobs).toHaveLength(19);
    expect(result.visibleJobs.map((job) => job.job_id)).toEqual(['one', 'two', 'three']);
    expect(result.recencyCounts.today).toBe(3);
    expect(result.levelCounts).toEqual({ intern: 0, entry: 3, mid: 0, senior: 12, staff: 0, unknown: 0 });
  });

  test('each facet removes only its own filter and honors query, score and sponsorship', () => {
    const jobs = [row('entry'), row('mid', { seniority: 'mid' }),
      row('old', { days_ago: 5 }), row('old-senior', { days_ago: 5, seniority: 'senior' }),
      row('unrelated', { title: 'Accountant' }), row('low', { match_score: 20 }),
      row('refused', { sponsorship: 'refused' })];
    const narrow = selectForYouJobs(jobs, filters({ search: 'engineer', minScore: 50, seniorityLevels: ['entry'] }));
    expect(narrow.recencyCounts.today).toBe(1);
    expect(narrow.recencyCounts['7d']).toBe(2);
    expect(narrow.levelCounts.mid).toBe(1);
    expect(narrow.levelCounts.senior).toBe(0);
    const week = selectForYouJobs(jobs, filters({ recency: '7d', search: 'engineer', minScore: 50 }));
    expect(week.levelCounts.senior).toBe(1);
  });

  test('unknown dates and unknown levels remain counted when the listing keeps them', () => {
    const result = selectForYouJobs([row('unknown', { days_ago: null, seniority: 'unknown' }),
      row('first-seen', { days_ago: null, first_seen_days_ago: 4 })], filters());
    expect(result.visibleJobs.map((job) => job.job_id)).toEqual(['unknown']);
    expect(result.recencyCounts.today).toBe(1);
    expect(result.recencyCounts['7d']).toBe(2);
    expect(result.levelCounts.unknown).toBe(1);
  });

  test('hiding by a normalized URL survives a changed job id', () => {
    const link = 'https://example.com/jobs/1234';
    const result = selectForYouJobs([row('new-id', { apply_link: `${link}?utm_source=mail` })], filters({
      hiddenJobIds: new Set([`url:${applyUrlKey(link)}`]),
    }));
    expect(result.visibleJobs).toHaveLength(0);
    expect(result.recencyCounts.today).toBe(0);
  });

  test('Include applied restores the role in both facets and total', () => {
    const result = selectForYouJobs([row('applied')], filters({ showApplied: true, getJobStatus: () => 'rejected' }));
    expect(result.visibleJobs).toHaveLength(1);
    expect(result.recencyCounts.today).toBe(1);
    expect(result.levelCounts.entry).toBe(1);
  });
});

describe('Today and Yesterday are single days - no card in both', () => {
  const jobs = [
    row('t1', { days_ago: 0 }), row('t2', { days_ago: 0 }),
    row('y1', { days_ago: 1 }), row('y2', { days_ago: 1 }), row('y3', { days_ago: 1 }),
    row('d2', { days_ago: 2 }), row('d3', { days_ago: 3 }), row('d6', { days_ago: 6 }),
    row('seen-today', { days_ago: null, first_seen_days_ago: 0 }),
    row('seen-yesterday', { days_ago: null, first_seen_days_ago: 1 }),
  ];
  const ids = (recency: ForYouFilters['recency']) =>
    selectForYouJobs(jobs, filters({ recency })).visibleJobs.map((job) => job.job_id).sort();

  test('Yesterday shows only yesterday, never today', () => {
    expect(ids('today')).toEqual(['seen-today', 't1', 't2']);
    expect(ids('yesterday')).toEqual(['seen-yesterday', 'y1', 'y2', 'y3']);
    expect(ids('today').filter((id) => ids('yesterday').includes(id))).toEqual([]);
  });

  test('the wider windows still include today, so no role is lost', () => {
    expect(ids('3d')).toEqual(['d2', 'seen-today', 'seen-yesterday', 't1', 't2', 'y1', 'y2', 'y3']);
    expect(ids('7d')).toHaveLength(jobs.length);
  });

  test('chip counts match what each chip lists', () => {
    const { recencyCounts } = selectForYouJobs(jobs, filters());
    expect(recencyCounts).toEqual({ today: 3, yesterday: 4, '3d': 8, '7d': 10, '30d': 10 });
  });
});

test.each([3, 7, 30] as const)('last %i days counts today as day one', days => {
  const jobs = [row('inside', { days_ago: days - 1 }), row('outside', { days_ago: days })];
  expect(selectForYouJobs(jobs, filters({recency: `${days}d` as const})).visibleJobs).toEqual([jobs[0]]);
});

test('explicit ordering is monotonic across sources and pages, even with many jobs from one board', () => {
  const jobs = Array.from({ length: 45 }, (_, i) => row(String(i), {
    days_ago: i % 3, match_score: 99 - i, score_version: 'fit-v2.17', tenant: i < 30 ? 'first' : 'second',
    board_kind: i === 0 ? 'marketplace' : undefined,
  }));
  const result = (sortBy: ForYouFilters['sortBy']) =>
    selectForYouJobs(jobs, filters({ recency: '3d', sortBy })).visibleJobs;
  expect(result('highest').map(j => j.match_score)).toEqual(jobs.map(j => j.match_score));
  expect(result('posted').map(j => j.days_ago)).toEqual(jobs.map(j => j.days_ago).sort());
});

test('highest score leaves unscored rows last even when they carry a legacy number', () => {
  const jobs = [row('unknown', { match_score: 99 }), row('scored', { match_score: 60, score_version: 'fit-v2.17' })];
  expect(selectForYouJobs(jobs, filters({ sortBy: 'highest' })).visibleJobs.map(j => j.job_id))
    .toEqual(['scored', 'unknown']);
});

test('one employer requisition across Workday and its careers site folds after filters', () => {
  const shared = { tenant: 'acme', company: 'Acme', title: 'HR Technology Analyst' };
  const wd = row('wd', { ...shared, canonical_employer_id: 'emp_123456789abc', location: 'USA - NC - Durham',
    apply_link: 'https://acme.wd1.myworkdayjobs.com/External/job/Durham/HR-Tech_2644363' });
  const web = row('web', { ...shared, location: 'Durham, NC', days_ago: 1,
    apply_link: 'https://careers.acme.com/hr-tech/job/2644363' });
  const opts = filters({ collapseReposts: true, recency: '7d' });
  const result = selectForYouJobs([wd, web], opts);
  expect(result.visibleJobs).toEqual([wd]);
  expect(result.repostsFolded).toBe(1);
  expect(selectForYouJobs([wd, web], { ...opts, hiddenJobIds: new Set(['wd']) }).visibleJobs).toEqual([web]);
  expect(selectForYouJobs([wd, web], { ...opts, collapseReposts: false }).visibleJobs).toHaveLength(2);
  for (const other of [
    { ...web, tenant: 'elsewhere' }, { ...web, title: 'HRIS Analyst' }, { ...web, company: 'Different' },
    { ...web, canonical_employer_id: 'emp_111111111111' },
    { ...web, apply_link: 'https://careers.acme.com/hr-tech/job/2644364' },
    { ...web, apply_link: 'https://careers.other.com/hr-tech/job/2644363' },
    { ...web, apply_link: 'https://careers.acme.com/hr-tech/job/2644363?id=other' },
  ]) expect(selectForYouJobs([wd, other], opts).visibleJobs).toHaveLength(2);
});

test('a filtered original cannot hide an eligible repost', () => {
  for (const original of [{ seniority: 'senior' as const }, { days_ago: 6 }]) {
    const result = selectForYouJobs([row('old', original), row('today', { possible_duplicate_of: 'old' })],
      filters({ collapseReposts: true }));
    expect(result.visibleJobs.map(j => j.job_id)).toEqual(['today']);
    expect(result.repostsFolded).toBe(0);
    expect(result.levelCounts.entry).toBe(1);
  }
});

test('confirmed levels only applies consistently to all facets, including estimates', () => {
  const result = selectForYouJobs([row('entry'), row('senior', { seniority: 'senior' }),
    row('guess', { seniority: 'unknown', level_estimate: { level: 'entry', basis: 'training' } }),
    row('none', { seniority: 'unknown' })], filters({ includeUnknown: false }));
  expect(result.visibleJobs.map(j => j.job_id)).toEqual(['entry']);
  expect(result.recencyCounts.today).toBe(1);
  expect(result.companyFacets[0].count).toBe(1);
  expect(result.levelCounts.unknown).toBe(2);
  expect(result.levelCounts.senior).toBe(1);
});

test('new-only count includes a new copy when the original was already seen', () => {
  const jobs = [row('old'), row('fresh', { possible_duplicate_of: 'old', apply_link: 'https://example.com/jobs/old?utm_source=feed', first_seen_at: '2026-12-12T10:00:00Z' })];
  const params = filters({ collapseReposts: true, seenThrough: '2026-12-11T10:00:00Z' });
  const all = selectForYouJobs(jobs, params);
  expect(all.newCount).toBe(1);
  expect(all.repostCounts.get('old')).toBe(1);
  const fresh = selectForYouJobs(jobs, { ...params, newOnly: true });
  expect(fresh.visibleJobs.map(j => j.job_id)).toEqual(['fresh']);
  expect(fresh.repostsFolded).toBe(0);
});

describe('initial date based on visible resume and role matches', () => {
  const fit = { score_version: 'fit-v2.14', eligibility: 'eligible',
    role_alignment: { tier: 'exact_specialty' } } as const;
  const recent = row('recent', { fit, days_ago: 3, title: 'Software Engineer II' });
  const decide = (jobs: WorkdayJob[], over: Partial<ForYouFilters> = {}) =>
    selectForYouJobs(jobs, filters({ preferredTitles: ['Senior Software Engineer'], ...over })).initialRecency;

  test('best match distinguishes a target or exact specialty from the rest of its occupation', () => {
    const jobs = [
      row('broad', { title: 'Recruiter', match_score: 76, fit: { ...fit, role_alignment: { tier: 'same_family' } } }),
      row('target', { title: 'Workday Analyst', days_ago: 2, match_score: 72, fit: { ...fit, role_alignment: { tier: 'same_family' } } }),
      row('specialty', { title: 'People Systems Analyst', days_ago: 1, match_score: 68, fit }),
      row('preview', { title: 'Workday Analyst', score_basis: 'title_only', fit, match_score: 73 }),
    ];
    const order = (sortBy: ForYouFilters['sortBy']) =>
      selectForYouJobs(jobs, filters({ recency: '7d', preferredTitles: ['Workday Analyst'], sortBy }))
        .visibleJobs.map(j => j.job_id);
    expect(order('score')).toEqual(['specialty', 'target', 'broad', 'preview']);
    expect(order('posted')).toEqual(['broad', 'preview', 'specialty', 'target']);
    expect(order('highest')).toEqual(['broad', 'preview', 'target', 'specialty']);
  });

  test('power and controls specialties do not promote fire protection or software jobs', () => {
    const job = (title: string, days_ago: number) => row(title, { title, days_ago, match_score: 62,
      fit: { ...fit, role_alignment: { tier: 'same_family' } } });
    const jobs = [job('Fire Protection Engineer, EHS', 0), job('Power BI Engineer', 0),
      job('Power Station Design Engineer', 3), job('I&C Hardware Engineer - New Grad', 2),
      job('Electric Distribution Engineer, Associate', 4), job('Power Generation Software Engineer', 1)];
    const order = (preferredTitles: string[]) => selectForYouJobs(jobs, filters({ recency: '7d', preferredTitles }))
      .visibleJobs.map(j => j.title);
    expect(order(['Power Systems Engineer', 'Protection Engineer', 'Controls Engineer']).slice(0, 3))
      .toEqual(['I&C Hardware Engineer - New Grad', 'Power Station Design Engineer', 'Electric Distribution Engineer, Associate']);
    expect(order(['Fire Protection Engineer'])[0]).toBe('Fire Protection Engineer, EHS');
    expect(order(['Software Engineer'])[0]).toBe('Power Generation Software Engineer');
  });

  test('a confirmed electrical specialty ranks ahead of broad engineering alternatives on a power search', () => {
    const specialty = { ...fit, role_alignment: { tier: 'adjacent_specialty', source: 'legacy_families' } } as const;
    const jobs = [
      row('mechanical', { title: 'Mechanical Design Engineer', match_score: 71,
        fit: { ...fit, role_alignment: { tier: 'adjacent_family' } } }),
      row('electrical', { title: 'Electrical Design Engineer', fit: specialty, days_ago: 2, match_score: 62 }),
      row('controls', { title: 'I&C Engineer', fit: specialty, days_ago: 4, match_score: 68 }),
      row('strong', { title: 'Hardware Engineer', fit, match_score: 88 }),
      row('demoted', { title: 'Grid Resilience Engineer', fit: specialty, sponsorship_demoted: true }),
    ];
    const order = (preferredTitles: string[], sortBy: ForYouFilters['sortBy'] = 'score') =>
      selectForYouJobs(jobs, filters({ recency: '7d', preferredTitles, sortBy })).visibleJobs.map(j => j.job_id);
    expect(order(['Power Systems Engineer'])).toEqual(['strong', 'controls', 'electrical', 'mechanical', 'demoted']);
    expect(order(['Mechanical Design Engineer'])).toContain('electrical');
    expect(order(['Mechanical Design Engineer']).indexOf('mechanical')).toBeLessThan(3);
    expect(order(['Power Systems Engineer'], 'highest')).toEqual(['strong', 'demoted', 'mechanical', 'controls', 'electrical']);
  });

  test('preserves a confirmed nontechnical specialty inside the occupation', () => {
    const jobs = [
      row('broad', { title: 'Recruiter', match_score: 76, fit: { ...fit, role_alignment: { tier: 'same_family' } } }),
      row('hris', { title: 'HRIS Analyst', days_ago: 2, match_score: 72,
        fit: { ...fit, role_alignment: { tier: 'adjacent_specialty', source: 'legacy_families' } } }),
    ];
    const result = selectForYouJobs(jobs, filters({ recency: '7d', preferredTitles: ['Workday Analyst'] }));
    expect(result.visibleJobs.map(j => j.job_id)).toEqual(['hris', 'broad']);
  });

  test('opens the month for a supported match when the week is empty', () => {
    const older = { ...recent, days_ago: 12 };
    expect(decide([older])).toBe('30d');
    expect(decide([older], { hiddenJobIds: new Set(['recent']) })).toBe('today');
    expect(decide([{ ...older, title: 'Project Manager' }])).toBe('today');
    expect(decide([recent, { ...older, job_id: 'old' }])).toBe('7d');
  });

  test('a possible or better preferred role today keeps Today', () => {
    expect(decide([row('today', { fit, match_score: 50 }), recent])).toBe('today');
  });

  test('today in another catalog cannot mask the weekly Workday matches', () => {
    const today = row('today', { fit, source: 'Greenhouse' });
    const older = { ...recent, source: 'Workday' };
    expect(decide([today, older])).toBe('7d');
    expect(decide([today, { ...older, score_basis: 'title_only' }])).toBe('today');
    expect(decide([today, older, row('wd', { fit, ats: 'workday' })])).toBe('today');
    expect(decide([today, older], { hiddenJobIds: new Set(['recent']) })).toBe('today');
    expect(selectForYouJobs([today, older], filters({ recency: 'today' })).visibleJobs).toEqual([today]);
  });

  test.each<Partial<WorkdayJob>>([
    { title: 'Sales Engineer' }, { title: 'Software Engineering Manager' },
    { match_score: 49 }, { score_basis: 'title_only' }, { fit: undefined },
    { fit: { ...fit, eligibility: 'ineligible' } },
    { fit: { ...fit, role_alignment: { tier: 'unrelated' } } },
  ])('a poor or unconfirmed match cannot block the week %j', (over) => {
    expect(decide([row('today', { fit, ...over }), recent])).toBe('7d');
  });

  test('does not widen for hidden, applied, out of level or out of window roles', () => {
    const today = row('today', { title: 'Sales Engineer', fit });
    expect(decide([today, recent, row('late', { fit, days_ago: 9 }),
      row('staff', { fit, seniority: 'staff', days_ago: 2 }), row('done', { fit, days_ago: 5 })],
    { hiddenJobIds: new Set(['recent']), getJobStatus: id => id === 'done' ? 'applied' : null })).toBe('today');
  });

  test('uses resume alignment without titles and handles nontechnical preferences', () => {
    const today = row('today', { fit: { ...fit, role_alignment: { tier: 'adjacent_family' } } });
    expect(decide([today, recent], { preferredTitles: [] })).toBe('7d');
    const accounting = { ...recent, title: 'Senior Tax Accountant' };
    expect(decide([today, accounting], { preferredTitles: ['Tax Accountant'] })).toBe('7d');
    expect(decide([today, accounting], { preferredTitles: ['Registered Nurse'] })).toBe('today');
  });

  test('common developer and engineer wording still identifies the preferred role', () => {
    const other = row('other', { fit, title: 'Sales Engineer' });
    const dev = { ...recent, title: 'Software Development Engineer' };
    expect(decide([other, dev], { preferredTitles: ['Software Developer'] })).toBe('7d');
    const api = { ...recent, title: 'Senior Back End Software Engineer' };
    expect(decide([other, api], { preferredTitles: ['Backend Developer'] })).toBe('7d');
    expect(decide([{ ...api, days_ago: 0 }, recent], { preferredTitles: ['Backend Developer'] })).toBe('today');
  });

  test('a missing resume score keeps the original empty-day fallback', () => {
    expect(decide([row('today'), row('older', { days_ago: 3 })])).toBe('today');
    expect(decide([row('older', { days_ago: 3 })])).toBe('7d');
  });
});

test('distinct eligible application links stay visible while tracking variants fold', () => {
  const fit = { score_version: 'fit-v2.14', eligibility: 'eligible' } as const;
  const original = row('first', { fit });
  const sibling = row('other', { fit, possible_duplicate_of: 'first' });
  const copy = row('copy', { fit, possible_duplicate_of: 'first',
    apply_link: original.apply_link + '?utm_source=example' });
  const result = selectForYouJobs([original, sibling, copy], filters({ collapseReposts: true }));
  expect(result.visibleJobs.map(j => j.job_id).sort()).toEqual(['first', 'other']);
  expect(result.repostsFolded).toBe(1);
  expect(result.recencyCounts.today).toBe(2);
});

test('fingerprint grouping preserves separate employers and application destinations', () => {
  const shared = { description_fingerprint: 'c'.repeat(40), location: 'Seattle',
    fit: { score_version: 'fit-v2.22', eligibility: 'eligible' as const } };
  const first = row('10633909', shared);
  const second = row('10633910', { ...shared, possible_duplicate_of: first.job_id });
  const third = row('10633912', shared);
  const copy = row('copy', { ...shared, apply_link: first.apply_link + '?utm_medium=email' });
  const other = row('other', { ...shared, company: 'Another employer', apply_link: first.apply_link });
  const view = selectForYouJobs([first, second, third, copy, other], filters({ collapseReposts: true }));
  expect(view.visibleJobs).toHaveLength(4);
  expect(view.repostsFolded).toBe(1);
  expect(view.recencyCounts.today).toBe(4);
});

describe('Evidence on personalized boards', () => {
  test('preserves attainable senior roles on my board and respects an explicit level filter', () => {
    const job = row('senior', { seniority: 'mid', posted_seniority: 'senior', experience_minimum: 3 });
    const mine = selectForYouJobs([job], filters({ includeAttainable: true }));
    expect(mine.visibleJobs).toEqual([job]);
    expect(mine.levelCounts).toMatchObject({ mid: 0, senior: 1 });
    expect(selectForYouJobs([job], filters()).visibleJobs).toEqual([]);
    expect(selectForYouJobs([job], filters({ seniorityLevels: ['senior'] })).visibleJobs).toEqual([job]);
  });

  test('groups exact descriptions only at the same place after filters, with a reversible toggle', () => {
    const base = { description_fingerprint: 'a'.repeat(40), location: 'Chicago, IL',
      fit: { score_version: 'fit-v2.18', eligibility: 'eligible' as const } };
    const jobs = [row('older', { ...base, days_ago: 1, company: 'Other brand', apply_link: 'https://example.com/jobs/new?utm_medium=email' }),
      row('new', { ...base, company: 'Other brand' }),
      row('other city', { ...base, location: 'Austin, TX' }), row('other JD', { ...base, description_fingerprint: 'b'.repeat(40) })];
    const result = selectForYouJobs(jobs, filters({ collapseReposts: true, sortBy: 'posted', recency: '3d' }));
    expect(result.visibleJobs.map(j => j.job_id)).toEqual(['new', 'other city', 'other JD']);
    expect(result.repostCounts.get('new')).toBe(1);
    expect(result.recencyCounts.today).toBe(3);
    expect(selectForYouJobs(jobs, filters({ recency: '3d' })).visibleJobs).toHaveLength(4);
    expect(selectForYouJobs(jobs, filters({ collapseReposts: true, search: 'other brand' })).visibleJobs[0].job_id).toBe('new');
  });

  test.each(['posted', 'score', 'highest'] as const)('keeps clear conflicts out of a thin board sorted by %s', sortBy => {
    const base = { score_version: 'fit-v2.20' };
    const jobs = [
      row('weak', { match_score: 42, fit: base }),
      row('wrong', { match_score: 29, fit: { ...base, eligibility: 'ineligible' } }),
      row('different', { match_score: 55, fit: { ...base, role_alignment: { tier: 'unrelated', cross_domain: true } } }),
      row('specialty', { score_basis: 'title_only', match_score: 40, fit: { ...base,
        hard_constraints: [{ type: 'occupation_evidence', status: 'missing' }] } }),
    ];
    const result = selectForYouJobs(jobs, filters({ sortBy }));
    expect(result.visibleJobs.map(j => j.job_id)).toEqual(['weak']);
    expect(result.recencyCounts.today).toBe(1);
    expect(result.weakerMatchCount).toBe(3);
    expect(selectForYouJobs(jobs, filters({ sortBy, showWeaker: true })).visibleJobs).toHaveLength(4);
  });

  test('thin personalized boards keep weak matches only with supporting role evidence', () => {
    const fit = { score_version: 'fit-v2.20', eligibility: 'eligible' as const };
    const weak = { match_score: 42, fit };
    const jobs = [
      row('preferred', { ...weak, title: 'Back-End Engineer II' }),
      row('related', { ...weak, title: 'Software Engineer', matched_skills: ['Java'],
        fit: { ...fit, role_alignment: { tier: 'exact_specialty' } } }),
      row('unrelated', { ...weak, title: 'Nuclear Medicine Technologist',
        fit: { ...fit, role_alignment: { tier: 'adjacent_family' } } }),
      row('unknown', { ...weak, title: 'Laborer' }),
      row('unlikely', { ...weak, match_score: 23, title: 'Backend Engineer' }),
      row('wrong', { ...weak, title: 'Backend Engineer',
        fit: { ...fit, role_alignment: { tier: 'unrelated' } } }),
      row('provisional', { ...weak, score_basis: 'title_only' }),
      row('alternate', { title: 'Cloud Engineer', fit, match_score: 74 }),
    ];
    const prefs = { preferredTitles: ['Backend Engineer', 'Engineer'] };
    const result = selectForYouJobs(jobs, filters(prefs));
    expect(result.visibleJobs.map(j => j.job_id).sort()).toEqual(['alternate', 'preferred', 'provisional', 'related']);
    expect(result.recencyCounts.today).toBe(4);
    expect(selectForYouJobs(jobs, filters({ ...prefs, showWeaker: true })).visibleJobs).toHaveLength(8);
  });

  test('a confirmed specialty gap can be expanded even on a thin board', () => {
    const job = row('a', { match_score: 49, fit: { score_version: 'fit-v2.18',
      hard_constraints: [{ type: 'occupation_evidence', status: 'missing' }] } });
    expect(selectForYouJobs([job], filters()).weakerMatchCount).toBe(1);
    expect(selectForYouJobs([job], filters({ showWeaker: true })).visibleJobs).toEqual([job]);
  });
});

test.each([
  'https://acme.wd1.myworkdayjobs.com/External/job/USA-IL/Engineer_R1234567',
  'https://jobs.acme.com/positions/1234567?gh_jid=1234567',
])('one confirmed requisition can have two location spellings: %s', link => {
  const first = row('direct', { apply_link: link, location: 'IL - Work from home', canonical_employer_id: 'emp_123456789abc' });
  const second = row('mirror', { apply_link: link + (link.includes('?') ? '&' : '?') + 'utm_source=web',
    location: 'Work at Home, Illinois', days_ago: 1 });
  const opts = filters({ recency: '7d', collapseReposts: true });
  const jobs = mergeJobs([first], [second]);
  expect(jobs).toHaveLength(2);
  const result = selectForYouJobs(jobs, opts);
  expect(result.visibleJobs).toEqual([first]);
  expect(result.repostsFolded).toBe(1);
  expect(result.recencyCounts['7d']).toBe(1);
  expect(selectForYouJobs(jobs, { ...opts, collapseReposts: false }).visibleJobs).toHaveLength(2);
  expect(selectForYouJobs(jobs, { ...opts, hiddenJobIds: new Set(['direct']) }).visibleJobs).toEqual([second]);
  for (const other of [
    { ...second, canonical_employer_id: 'emp_111111111111' },
    { ...second, company: 'Another employer' }, { ...second, title: 'Software Engineer II' },
    { ...second, apply_link: link.replaceAll('1234567', '1234568') },
  ]) expect(selectForYouJobs([first, other], opts).visibleJobs).toHaveLength(2);
});

test('shared generic application pages cannot establish identity', () => {
  const apply_link = 'https://acme.com/careers/jobs';
  const result = selectForYouJobs([row('a', { apply_link, location: 'IL' }),
    row('b', { apply_link, location: 'TX' })], filters({ collapseReposts: true }));
  expect(result.visibleJobs).toHaveLength(2);
});
