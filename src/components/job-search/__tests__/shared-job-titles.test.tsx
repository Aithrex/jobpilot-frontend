/**
 * The shared job-title set (`useJobTitles`) is ONE source of truth for the
 * Career-portal panels (Live listings Customize) and the For-you Job feed.
 *
 * These tests cover the contract that used to be four independent stores:
 *  - editing titles in one surface is visible in the other, with no reload
 *  - a saved, user-edited set is never clobbered by a later resume fetch
 *  - the 40-title cap and the thin-resume (< 4) auto-suggest path survive
 *  - the resume seed + LLM synth fire ONCE even when both surfaces mount
 *  - the titles are editable from Job feed (For you) and Live listings Customize
 *
 * Only `apiService` is mocked; the store, hooks, providers and panels run real.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest';

import { apiService } from '@/lib/api';
import { hydrateJobTitles, resetJobTitlesStore, undoResumeTitleSync } from '@/hooks/useJobTitles';
import { currentAccountKey } from '@/lib/accountKey';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  CombinedJobsProvider,
  useCombinedJobsCtx,
} from '@/components/job-search/CombinedJobsProvider';
import { CombinedJobsPanel } from '@/components/job-search/CombinedJobsPanel';
import { JobFeedSheet } from '@/components/job-search/JobFeedSheet';

vi.mock('@/lib/api', () => ({
  companyLogoSrc: (logoUrl?: string | null) => logoUrl ?? null,
  apiService: {
    getTitleSeed: vi.fn(),
    getBoardSnapshot: vi.fn(),
    getResume: vi.fn(),
    suggestPipelineFilters: vi.fn(),
    searchWorkdayJobs: vi.fn(),
    searchCareerPagesJobs: vi.fn(),
    searchMncJobs: vi.fn(),
    getWorkdayCatalog: vi.fn(),
    getCareerPagesCatalog: vi.fn(),
    getMncCatalog: vi.fn(),
    getSavedJobs: vi.fn(),
    getJobFilters: vi.fn(),
  },
}));

const api = apiService as unknown as Record<string, Mock>;

// Must track `useJobTitles.CACHE_KEY`. Bumped to v2 with the title
// canonicalization change, which abandons every v1 cache on purpose - see
// the comment on CACHE_KEY.
const SHARED_CACHE_KEY = 'combined_jobs_prefs_v2';
const SEED_FINGERPRINT = 'fp-resume-set-1';
const RESUME_TITLES = [
  'Backend Engineer',
  'Data Engineer',
  'Platform Engineer',
  'Site Reliability Engineer',
];

function okTitleSeed(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      fingerprint: SEED_FINGERPRINT,
      resume_titles: RESUME_TITLES,
      synth_titles: [],
      resume_count: 1,
      cached: true,
      ...overrides,
    },
    status: 200,
  };
}

/** A full (empty) scan payload - the Careers panel renders every field. */
function okScan() {
  return {
    data: {
      ok: true,
      generated_at: '',
      jobs: [],
      total: 0,
      window_counts: { today: 0, d1: 0, d3: 0, d7: 0, d30: 0 },
      query_terms: [],
      tenants_done: 0,
      tenants_total: 0,
      tenants_with_results: 0,
      industries_available: [],
      cache_hit: false,
      errors: [],
    },
    status: 200,
  };
}

const SEARCH_FNS = ['searchWorkdayJobs', 'searchCareerPagesJobs', 'searchMncJobs'] as const;
const CATALOG_FNS = ['getWorkdayCatalog', 'getCareerPagesCatalog', 'getMncCatalog'] as const;

const JOB_PROPS = {
  isJobSaved: () => false,
  getJobStatus: () => null,
  saveJob: vi.fn(),
  unsaveJob: vi.fn(),
  quickApply: vi.fn(),
};

/** Always-visible opener - CombinedJobsPanel only shows "Open Job feed" before
 *  the first scan finishes, which is too late for most of these tests. */
function JobFeedOpener() {
  const { setCustomizeOpen } = useCombinedJobsCtx();
  return (
    <button type="button" onClick={() => setCustomizeOpen(true)}>
      Open shared Job feed
    </button>
  );
}

/** For you with its Job feed drawer. The second surface, Careers (Live
 *  listings), was deleted on 2026-11-12, so titles now have one editor. */
function renderJobFeed() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter>
      <TooltipProvider>
        <CombinedJobsProvider>
          <JobFeedOpener />
          <JobFeedSheet />
          <div data-testid="opportunities">
            <CombinedJobsPanel {...JOB_PROPS} />
          </div>
        </CombinedJobsProvider>
      </TooltipProvider>
    </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openJobFeed(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /open shared job feed/i }));
  await screen.findByPlaceholderText('Type a job title and press Enter');
}

async function closeJobFeed(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard('{Escape}');
  await waitFor(() =>
    expect(screen.queryByPlaceholderText('Type a job title and press Enter')).not.toBeInTheDocument(),
  );
}

function jobFeedTitlesInput() {
  return screen.getByPlaceholderText('Type a job title and press Enter');
}

function cachedTitles(): string[] {
  return JSON.parse(localStorage.getItem(SHARED_CACHE_KEY) ?? '{}').titles ?? [];
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  resetJobTitlesStore();
  api.getTitleSeed.mockResolvedValue(okTitleSeed());
  api.getBoardSnapshot.mockResolvedValue({ data: { available: false } });
  api.getResume.mockResolvedValue({
    data: { resume: { job_titles: RESUME_TITLES } },
    status: 200,
  });
  api.suggestPipelineFilters.mockResolvedValue({
    data: { suggestions: { workday_titles: [] } },
    status: 200,
  });
  for (const fn of SEARCH_FNS) api[fn].mockResolvedValue(okScan());
  for (const fn of CATALOG_FNS) {
    api[fn].mockResolvedValue({ data: { total: 0, industries: [] }, status: 200 });
  }
  api.getSavedJobs.mockResolvedValue({ data: { jobs: [] }, status: 200 });
  api.getJobFilters.mockResolvedValue({ data: { filters: null }, status: 200 });
});

describe('shared job titles', () => {
  test('displays eligible preview cards before scans settle and rolls them into the full board', async () => {
    const job = (id: string) => ({
      job_id: id, title: `Backend Engineer ${id}`, company: `Acme ${id}`, seniority: 'entry',
      days_ago: 2, match_score: 88, geo_us: true, apply_link: `https://example.com/jobs/${id}`,
    });
    api.getSavedJobs.mockResolvedValueOnce({ data: { jobs: [{ job_id: 'applied', status: 'applied' }] } });
    api.getBoardSnapshot.mockResolvedValueOnce({ data: {
      available: true, preview: true, fresh: false,
      sources: { workday: { ...okScan().data, jobs: [job('early'), job('applied')] } },
    } });
    let settle!: (result: unknown) => void;
    api.searchWorkdayJobs.mockImplementationOnce(() => new Promise(resolve => { settle = resolve; }));
    renderJobFeed();
    await screen.findByText(/Backend Engineer early/i);
    expect(screen.getByText(/Showing early matches/)).toBeInTheDocument();
    expect(screen.queryByText(/Backend Engineer applied/i)).not.toBeInTheDocument();
    await act(async () => settle({ data: { ...okScan().data, jobs: [job('complete')] } }));
    await screen.findByText(/Backend Engineer complete/i);
    await waitFor(() => expect(screen.queryByText(/Backend Engineer early/i)).not.toBeInTheDocument());
    expect(screen.queryByText(/Showing early matches/)).not.toBeInTheDocument();
    expect(api.getBoardSnapshot).toHaveBeenCalledTimes(1);
    for (const fn of SEARCH_FNS) expect(api[fn]).toHaveBeenCalledTimes(1);
  });

  test('Search commits a typed title without Enter and queues one search behind a running scan', async () => {
    let finish!: (result: ReturnType<typeof okScan>) => void;
    api.searchWorkdayJobs.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const user = userEvent.setup();
    renderJobFeed();
    await waitFor(() => expect(api.searchWorkdayJobs).toHaveBeenCalledTimes(1));
    await openJobFeed(user);
    await user.type(jobFeedTitlesInput(), 'Cloud Engineer');
    await user.click(screen.getByRole('button', { name: /^(queue )?search$/i }));
    expect(api.searchWorkdayJobs).toHaveBeenCalledTimes(1);
    await act(async () => finish(okScan()));
    await waitFor(() => expect(api.searchWorkdayJobs).toHaveBeenCalledTimes(2));
    for (const fn of SEARCH_FNS) {
      expect(api[fn].mock.calls[1][0].titles).toEqual([...RESUME_TITLES, 'Cloud Engineer']);
      expect(api[fn]).toHaveBeenCalledTimes(2);
    }
  });

  test('the first manually entered role can start a search on an account with no titles', async () => {
    api.getTitleSeed.mockResolvedValue(okTitleSeed({ resume_titles: [], resume_count: 0 }));
    api.getResume.mockResolvedValue({ data: {} });
    const user = userEvent.setup();
    renderJobFeed();
    await openJobFeed(user);
    await user.type(jobFeedTitlesInput(), 'Cloud Engineer{Enter}');
    await user.click(screen.getByRole('button', { name: /^search$/i }));
    await waitFor(() => expect(api.searchWorkdayJobs).toHaveBeenCalledTimes(1));
    expect(api.searchWorkdayJobs.mock.calls[0][0].titles).toEqual(['Cloud Engineer']);
  });

  test('3. mounting fires the title seed and the synth once', async () => {
    api.getTitleSeed.mockResolvedValue(
      okTitleSeed({ resume_titles: ['Backend Engineer'], resume_count: 1 }),
    );
    api.suggestPipelineFilters.mockResolvedValue({
      data: { suggestions: { workday_titles: ['Platform Engineer'] }, cached: false },
      status: 200,
    });

    renderJobFeed();

    await waitFor(() => expect(api.suggestPipelineFilters).toHaveBeenCalledTimes(1));
    expect(api.getTitleSeed).toHaveBeenCalledTimes(1);
    expect(api.getResume).not.toHaveBeenCalled();
  });

  test('4. a saved user-edited set is not clobbered when the fingerprint is unchanged', async () => {
    const user = userEvent.setup();
    const first = renderJobFeed();

    await openJobFeed(user);
    await screen.findByLabelText('Remove Backend Engineer');
    await user.type(jobFeedTitlesInput(), 'Custom Role X{Enter}');
    await waitFor(() => expect(cachedTitles()).toContain('Custom Role X'));
    await closeJobFeed(user);

    first.unmount();
    resetJobTitlesStore();

    api.getTitleSeed.mockResolvedValue(
      okTitleSeed({ resume_titles: ['Completely Different'] }),
    );
    renderJobFeed();

    await openJobFeed(user);
    expect(await screen.findByLabelText('Remove Custom Role X')).toBeInTheDocument();
    expect(screen.getByLabelText('Remove Backend Engineer')).toBeInTheDocument();
    expect(screen.queryByLabelText('Remove Completely Different')).not.toBeInTheDocument();
    expect(api.suggestPipelineFilters).not.toHaveBeenCalled();
  });

  test('4a. saved chips the server names as off-domain are dropped on load', async () => {
    // An electrical engineer's chips after the old "Suggest from resume":
    // software and IT-support titles saved alongside her own.
    localStorage.setItem(
      SHARED_CACHE_KEY,
      JSON.stringify({
        titles: ['Electrical Engineer', 'Software Development Engineer', 'IT Support Technician'],
        fingerprint: SEED_FINGERPRINT,
      }),
    );
    api.getTitleSeed.mockResolvedValue(
      okTitleSeed({
        resume_titles: ['Electrical Design Trainee'],
        match_titles: ['Electrical Engineer', 'Power Systems Engineer'],
        off_domain_titles: ['Software Development Engineer', 'IT Support Technician'],
      }),
    );
    const user = userEvent.setup();
    renderJobFeed();

    await openJobFeed(user);
    expect(await screen.findByLabelText('Remove Electrical Engineer')).toBeInTheDocument();
    expect(screen.queryByLabelText('Remove Software Development Engineer')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Remove IT Support Technician')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(cachedTitles()).not.toContain('Software Development Engineer'),
    );
  });

  test('4b. a changed fingerprint merges new resume titles into the saved set', async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      SHARED_CACHE_KEY,
      JSON.stringify({
        titles: ['Backend Engineer', 'Custom Role X'],
        fingerprint: SEED_FINGERPRINT,
      }),
    );

    api.getTitleSeed.mockResolvedValue(
      okTitleSeed({
        fingerprint: 'fp-after-upload',
        resume_titles: [
          'Backend Engineer',
          'Registered Nurse',
          'Data Engineer',
          'Clinical Nurse',
        ],
        resume_count: 3,
      }),
    );

    renderJobFeed();
    await openJobFeed(user);

    expect(await screen.findByLabelText('Remove Custom Role X')).toBeInTheDocument();
    expect(screen.getByLabelText('Remove Backend Engineer')).toBeInTheDocument();
    expect(screen.getByLabelText('Remove Registered Nurse')).toBeInTheDocument();
    expect(screen.getByLabelText('Remove Data Engineer')).toBeInTheDocument();
    expect(screen.getByLabelText('Remove Clinical Nurse')).toBeInTheDocument();
    expect(api.suggestPipelineFilters).not.toHaveBeenCalled();
  });

  test('5. the 40-title cap holds (39 + paste 3 => exactly 40)', async () => {
    const seed = Array.from({ length: 39 }, (_, i) => `Seed Title ${i + 1}`);
    localStorage.setItem(
      SHARED_CACHE_KEY,
      JSON.stringify({ titles: seed, fingerprint: SEED_FINGERPRINT }),
    );

    const user = userEvent.setup();
    renderJobFeed();

    await openJobFeed(user);
    await screen.findByLabelText('Remove Seed Title 1');

    await user.click(jobFeedTitlesInput());
    await user.paste('Extra One, Extra Two, Extra Three');

    expect(await screen.findByLabelText('Remove Extra One')).toBeInTheDocument();
    expect(screen.queryByLabelText('Remove Extra Two')).not.toBeInTheDocument();
    expect((await screen.findAllByText('40 / 40')).length).toBeGreaterThanOrEqual(1);
  });

  test('6. a thin resume (< 4 titles) auto-suggests once and merges deduped', async () => {
    api.getTitleSeed.mockResolvedValue(
      okTitleSeed({ resume_titles: ['Backend Engineer'], synth_titles: [] }),
    );
    api.suggestPipelineFilters.mockResolvedValue({
      data: {
        suggestions: {
          workday_titles: ['Platform Engineer', 'backend engineer', 'Data Engineer'],
        },
        cached: false,
      },
      status: 200,
    });

    const user = userEvent.setup();
    renderJobFeed();

    await waitFor(() => expect(api.suggestPipelineFilters).toHaveBeenCalledTimes(1));
    await openJobFeed(user);

    expect(await screen.findByLabelText('Remove Backend Engineer')).toBeInTheDocument();
    expect(await screen.findByLabelText('Remove Platform Engineer')).toBeInTheDocument();
    expect(await screen.findByLabelText('Remove Data Engineer')).toBeInTheDocument();
    expect(screen.queryByLabelText('Remove backend engineer')).not.toBeInTheDocument();
  });

  test('7. a resume with 4+ titles does NOT auto-suggest', async () => {
    renderJobFeed();

    await waitFor(() => expect(api.getTitleSeed).toHaveBeenCalled());
    expect(api.suggestPipelineFilters).not.toHaveBeenCalled();
  });

  test('7b. cached synth_titles skip the suggest-filters call', async () => {
    api.getTitleSeed.mockResolvedValue(
      okTitleSeed({
        resume_titles: ['Backend Engineer'],
        synth_titles: ['Platform Engineer', 'Data Engineer'],
      }),
    );

    const user = userEvent.setup();
    renderJobFeed();
    await openJobFeed(user);

    expect(await screen.findByLabelText('Remove Backend Engineer')).toBeInTheDocument();
    expect(screen.getByLabelText('Remove Platform Engineer')).toBeInTheDocument();
    expect(api.suggestPipelineFilters).not.toHaveBeenCalled();
  });

  test('8. Job feed drawer explains how titles shape For you matches', async () => {
    const user = userEvent.setup();
    renderJobFeed();

    await openJobFeed(user);
    for (const title of RESUME_TITLES) {
      expect(await screen.findByLabelText(`Remove ${title}`)).toBeInTheDocument();
    }
    expect(screen.getByText(/these titles shape your for you matches across employer sites/i)).toBeInTheDocument();
  });

});

// ── A seeker who changes resume (reported 2026-10-26) ──────────────────────
// The feed must follow the NEW resume: titles the old resume put there go,
// titles the seeker typed and deletions they made stay, the feed re-scans, and
// nobody whose resume did not change sees anything move.
describe('resume change re-derives the search titles', () => {
  const OLD_SEED = ['Backend Engineer', 'Data Engineer', 'Platform Engineer'];
  // A change of OCCUPATION: nothing in common with OLD_SEED.
  const NEW_SEED = ['Registered Nurse', 'Clinical Nurse', 'Nurse Practitioner'];

  /** `seed: null` = a set saved before provenance existed. */
  function savedWithBaseline(titles: string[], seed: string[] | null = OLD_SEED) {
    localStorage.setItem(
      SHARED_CACHE_KEY,
      JSON.stringify({ titles, fingerprint: SEED_FINGERPRINT, ...(seed ? { seed } : {}) }),
    );
  }
  const cachedSeed = () => JSON.parse(localStorage.getItem(SHARED_CACHE_KEY) ?? '{}').seed;
  const newResume = () =>
    api.getTitleSeed.mockResolvedValue(
      okTitleSeed({ fingerprint: 'fp-new-resume', resume_titles: ['RN'], match_titles: NEW_SEED }),
    );

  test('old-resume titles are replaced; typed titles and deletions survive; Undo restores', async () => {
    // Data Engineer was deleted by the seeker; Custom Role X was typed.
    savedWithBaseline(['Backend Engineer', 'Platform Engineer', 'Custom Role X']);
    newResume();
    const user = userEvent.setup();
    renderJobFeed();
    await openJobFeed(user);

    expect(await screen.findByLabelText('Remove Registered Nurse')).toBeInTheDocument();
    expect(screen.getByLabelText('Remove Clinical Nurse')).toBeInTheDocument();
    expect(screen.getByLabelText('Remove Custom Role X')).toBeInTheDocument();
    expect(screen.queryByLabelText('Remove Backend Engineer')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Remove Platform Engineer')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Remove Data Engineer')).not.toBeInTheDocument();
    expect(cachedTitles()).toEqual(['Registered Nurse', 'Clinical Nurse', 'Nurse Practitioner', 'Custom Role X']);
    expect(cachedSeed()).toEqual(NEW_SEED);
    expect(screen.queryByTestId('jobs-title-review')).not.toBeInTheDocument();

    act(() => undoResumeTitleSync());
    await waitFor(() =>
      expect(cachedTitles()).toEqual(['Backend Engineer', 'Platform Engineer', 'Custom Role X']),
    );
  });

  test('a new resume in the same line of work widens the titles and never shrinks them', async () => {
    // Reported 2026-10-27: a full-stack + cloud set became cloud-only.
    const before = ['Software Engineer', 'Backend Engineer', 'Frontend Engineer', 'React Developer'];
    savedWithBaseline([...before, 'Custom Role X'], before);
    api.getTitleSeed.mockResolvedValue(okTitleSeed({
      fingerprint: 'fp-cloud-resume', resume_titles: ['Cloud Engineer'],
      match_titles: ['Cloud Engineer', 'Software Engineer', 'Aws Engineer', 'DevOps Engineer'],
    }));
    renderJobFeed();
    await waitFor(() => expect(cachedTitles()).toHaveLength(8));
    expect(cachedTitles()).toEqual([
      'Cloud Engineer', 'Software Engineer', 'Aws Engineer', 'DevOps Engineer',
      'Backend Engineer', 'Frontend Engineer', 'React Developer', 'Custom Role X',
    ]);
  });

  test('a resume uploaded mid-session re-scans the feed with the new titles', async () => {
    savedWithBaseline(OLD_SEED);
    api.getTitleSeed.mockResolvedValue(okTitleSeed({ match_titles: OLD_SEED }));
    renderJobFeed();
    // Only the For-you feed scans MNC boards, so its calls count the feed's scans.
    await waitFor(() => expect(api.searchMncJobs).toHaveBeenCalledTimes(1));
    expect(api.searchMncJobs.mock.calls[0][0].titles).toEqual(OLD_SEED);

    newResume();
    act(() => {
      window.dispatchEvent(new CustomEvent('resume:set-changed'));
    });
    await waitFor(() => expect(api.searchMncJobs).toHaveBeenCalledTimes(2));
    expect(api.searchMncJobs.mock.calls[1][0].titles).toEqual(NEW_SEED);
  });

  test('an unchanged resume moves nothing and asks nothing', async () => {
    savedWithBaseline(['Backend Engineer', 'Custom Role X']);
    api.getTitleSeed.mockResolvedValue(okTitleSeed({ match_titles: OLD_SEED }));
    const user = userEvent.setup();
    renderJobFeed();
    await openJobFeed(user);

    expect(await screen.findByLabelText('Remove Custom Role X')).toBeInTheDocument();
    expect(cachedTitles()).toEqual(['Backend Engineer', 'Custom Role X']);
    expect(cachedSeed()).toEqual(OLD_SEED);
    expect(screen.queryByTestId('jobs-title-review')).not.toBeInTheDocument();
  });

  test('a set saved before provenance asks once and changes nothing until answered', async () => {
    savedWithBaseline(['Backend Engineer', 'Old Career Title'], null);
    api.getTitleSeed.mockResolvedValue(okTitleSeed({ match_titles: OLD_SEED }));
    const user = userEvent.setup();
    const first = renderJobFeed();

    const notice = await screen.findByTestId('jobs-title-review');
    expect(notice).toHaveTextContent('Old Career Title');
    expect(cachedTitles()).toEqual(['Backend Engineer', 'Old Career Title']);
    expect(cachedSeed()).toBeUndefined();

    await user.click(within(notice).getByRole('button', { name: 'Use resume titles' }));
    await waitFor(() => expect(cachedTitles()).toEqual(['Backend Engineer']));
    expect(cachedSeed()).toEqual(OLD_SEED);
    expect(screen.queryByTestId('jobs-title-review')).not.toBeInTheDocument();

    first.unmount();
    resetJobTitlesStore();
    renderJobFeed();
    await waitFor(() => expect(api.getTitleSeed).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('jobs-title-review')).not.toBeInTheDocument();
  });

  test('"Keep my titles" keeps them and never asks again', async () => {
    savedWithBaseline(['Backend Engineer', 'Hand Typed Role'], null);
    api.getTitleSeed.mockResolvedValue(okTitleSeed({ match_titles: OLD_SEED }));
    const user = userEvent.setup();
    const first = renderJobFeed();

    const notice = await screen.findByTestId('jobs-title-review');
    await user.click(within(notice).getByRole('button', { name: 'Keep my titles' }));
    await waitFor(() => expect(cachedSeed()).toEqual(OLD_SEED));
    expect(cachedTitles()).toEqual(['Backend Engineer', 'Hand Typed Role']);

    first.unmount();
    resetJobTitlesStore();
    renderJobFeed();
    await waitFor(() => expect(api.getTitleSeed).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('jobs-title-review')).not.toBeInTheDocument();
  });
});

// ── Two accounts on one browser (reported 2026-10-26) ──────────────────────
// A brand-new account with one resume searched the previous account's titles:
// logout cleared only the token, and the saved set was not tied to anyone.
describe('saved titles belong to the account that saved them', () => {
  const b64url = (o: object) =>
    btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const signIn = (sub: string) => {
    localStorage.setItem('auth_token', `${b64url({ alg: 'HS256' })}.${b64url({ sub })}.sig`);
    window.dispatchEvent(new CustomEvent('auth:token-changed'));
  };
  const BHAVYA_SEED = ['Network Engineer', 'Cloud Developer'];

  test("a new account never inherits the previous account's titles", async () => {
    signIn('tej@example.com');
    const tejKey = currentAccountKey();
    localStorage.setItem(SHARED_CACHE_KEY, JSON.stringify({
      titles: ['Java Developer', 'Tej Typed Role'], fingerprint: 'fp-tej', seed: ['Java Developer'], owner: tejKey,
    }));
    signIn('bhavya@example.com');
    api.getTitleSeed.mockResolvedValue(okTitleSeed({ fingerprint: 'fp-bhavya', match_titles: BHAVYA_SEED }));
    const user = userEvent.setup();
    renderJobFeed();
    await openJobFeed(user);

    expect(await screen.findByLabelText('Remove Network Engineer')).toBeInTheDocument();
    expect(screen.queryByLabelText('Remove Java Developer')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Remove Tej Typed Role')).not.toBeInTheDocument();
    expect(screen.queryByTestId('jobs-title-review')).not.toBeInTheDocument();
    const saved = JSON.parse(localStorage.getItem(SHARED_CACHE_KEY) ?? '{}');
    expect(saved.titles).toEqual(BHAVYA_SEED);
    expect(saved.owner).toBe(currentAccountKey());
    expect(saved.owner).not.toBe(tejKey);
  });

  test('switching account in the same tab drops the in-memory set and re-seeds', async () => {
    signIn('tej@example.com');
    api.getTitleSeed.mockResolvedValue(okTitleSeed({ fingerprint: 'fp-tej', match_titles: ['Java Developer'] }));
    await act(async () => { await hydrateJobTitles(); });
    expect(cachedTitles()).toEqual(['Java Developer']);

    api.getTitleSeed.mockResolvedValue(okTitleSeed({ fingerprint: 'fp-bhavya', match_titles: BHAVYA_SEED }));
    act(() => signIn('bhavya@example.com'));
    await act(async () => { await hydrateJobTitles(); });
    expect(cachedTitles()).toEqual(BHAVYA_SEED);
    expect(api.getTitleSeed).toHaveBeenCalledTimes(2);
  });

  test('the same account signing in again keeps its own curated titles', async () => {
    signIn('tej@example.com');
    localStorage.setItem(SHARED_CACHE_KEY, JSON.stringify({
      titles: ['Java Developer', 'Tej Typed Role'], fingerprint: SEED_FINGERPRINT,
      seed: ['Java Developer'], owner: currentAccountKey(),
    }));
    signIn('tej@example.com');
    api.getTitleSeed.mockResolvedValue(okTitleSeed({ match_titles: ['Java Developer'] }));
    await act(async () => { await hydrateJobTitles(); });
    expect(cachedTitles()).toEqual(['Java Developer', 'Tej Typed Role']);
  });
});

describe('the feed follows the time zone', () => {
  test('a zone change (travel or Settings) re-fetches a feed that already ran', async () => {
    renderJobFeed();
    await waitFor(() => expect(api.searchMncJobs).toHaveBeenCalledTimes(1));
    act(() => {
      window.dispatchEvent(new CustomEvent('timezone:changed'));
    });
    await waitFor(() => expect(api.searchMncJobs).toHaveBeenCalledTimes(2));
  });
});
