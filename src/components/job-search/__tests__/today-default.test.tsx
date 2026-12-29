import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import { CombinedJobsProvider, useCombinedJobsCtx } from '@/components/job-search/CombinedJobsProvider';
import { CombinedJobsPanel } from '@/components/job-search/CombinedJobsPanel';
import { useJobSearch } from '@/hooks/useJobSearch';
import type { WorkdayJob } from '@/types/jobs';

const state = vi.hoisted(() => ({ jobs: [] as WorkdayJob[], loading: false, refreshing: false, preview: false, scanned: 'Backend Engineer' }));
const recovery = vi.hoisted(() => ({ incomplete: 0, run: vi.fn() }));
vi.mock('@/hooks/useJobTitles', () => ({ useJobTitles: () => ({
  experienceView: null, reviewTitles: [], resolveReview: vi.fn(),
  resumeSync: null, undoResumeSync: vi.fn(), syncRevision: 0,
}) }));
vi.mock('@/hooks/useCombinedJobs', () => ({
  loadCombinedPrefs: () => ({}), saveCombinedPrefs: vi.fn(),
  useCombinedJobs: () => ({ jobs: state.jobs, ready: true, loading: state.loading, preview: state.preview, refreshing: state.refreshing, hasResult: true,
    lastScanTitles: [state.scanned], titles: ['Data Analyst'],
    canSearch: true, resumeSkillCount: 5, progress: { done: 3, total: 3 },
    states: { workday: {}, careers: {}, mncs: {
      error: recovery.incomplete ? 'partial' : null, incompleteEmployers: recovery.incomplete,
    } }, run: recovery.run, builtAt: 1 }),
}));
vi.mock('@/hooks/useAutoSync', () => ({ useAutoSync: () => ({ lastSyncedAt: 1, sync: vi.fn() }) }));
vi.mock('@/lib/api', () => ({ apiService: {
  getSavedJobs: vi.fn(async () => ({ data: { jobs: [] } })),
  getJobFilters: vi.fn(async () => ({ data: { filters: {} } })),
} }));
vi.mock('@/components/job-search/JobCard', () => ({
  JOB_FEED_GRID_CLASS: '', JOB_CARD_CLASS: '', ApplyConfirmDialog: () => null,
  JobCard: ({ job }: { job: { job_id: string } }) => <div data-testid="job-card">{job.job_id}</div>,
}));
vi.mock('@/components/CompanyLogo', () => ({ CompanyLogo: () => null }));
vi.mock('@/components/job-search/JobFitDetails', () => ({ WhyThisScoreButton: () => null }));

let feed: ReturnType<typeof useCombinedJobsCtx>;
function Board() {
  feed = useCombinedJobsCtx();
  const actions = useJobSearch();
  return <CombinedJobsPanel {...actions} />;
}

const rows = (n: number, daysAgo: number, prefix: string) =>
  Array.from({ length: n }, (_, i) => ({
    job_id: `${prefix}${i}`, title: `Role ${prefix}${i}`, company: `Company ${prefix}${i}`,
    seniority: 'entry', days_ago: daysAgo, match_score: 80,
    apply_link: `https://example.com/jobs/${prefix}${i}`,
  } as WorkdayJob));

function mount() {
  return render(<QueryClientProvider client={new QueryClient()}>
    <MemoryRouter><CombinedJobsProvider><Board /></CombinedJobsProvider></MemoryRouter>
  </QueryClientProvider>);
}

beforeEach(() => {
  recovery.incomplete = 0;
  recovery.run.mockReset();
  state.loading = false;
  state.preview = false;
  state.refreshing = false;
  state.scanned = 'Backend Engineer';
  localStorage.clear();
  sessionStorage.clear();
});

test('explains partial large-employer coverage and retries without hiding the visible jobs', async () => {
  state.jobs = rows(3, 0, 't');
  recovery.incomplete = 1;
  mount();
  await waitFor(() => expect(screen.getAllByTestId('job-card')).toHaveLength(3));
  expect(screen.getByTestId('jobs-source-failed')).toHaveTextContent("We couldn't finish checking 1 large employer.");
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(recovery.run).toHaveBeenCalledWith(true, undefined, 'retry');
  recovery.incomplete = 0;
  act(() => feed.setSearch('Role'));
  expect(screen.queryByTestId('jobs-source-failed')).not.toBeInTheDocument();
  expect(screen.getAllByTestId('job-card')).toHaveLength(3);
});

test('a thin Today still opens on Today, with no widening notice', async () => {
  state.jobs = [...rows(4, 0, 't'), ...rows(30, 2, 'w')];
  mount();
  await new Promise((r) => setTimeout(r, 50));
  expect(feed.recency).toBe('today');
  expect(screen.queryByText(/Few roles were posted today/)).not.toBeInTheDocument();
  expect(screen.getAllByTestId('job-card')).toHaveLength(4);
});

test('an empty Today opens the week once results settle', async () => {
  state.jobs = rows(30, 2, 'w');
  mount();
  await waitFor(() => expect(feed.recency).toBe('7d'));
  expect(feed.visibleJobs).toHaveLength(30);
});

test('a new search reconsiders the default date and preserves a deliberate selection', async () => {
  state.jobs = rows(2, 2, 'week');
  mount();
  await waitFor(() => expect(feed.recency).toBe('7d'));
  state.scanned = 'Cloud Engineer';
  state.jobs = rows(2, 0, 'new');
  act(() => feed.setSearch('Role'));
  await waitFor(() => expect(feed.recency).toBe('today'));
  act(() => feed.setRecency('today'));
  state.scanned = 'Data Analyst';
  state.jobs = rows(2, 2, 'week');
  act(() => feed.setSearch(''));
  expect(feed.recency).toBe('today');
});

test('switching country clears the old city and region, even when the city control disappears', async () => {
  state.jobs = rows(1, 0, 't').map(j => ({ ...j, location: 'Toronto, ON', country_code: 'CA', geo_us: false }));
  mount();
  act(() => { feed.setRegion('Texas'); feed.setCity('Austin'); });
  act(() => feed.setCountry('CA'));
  expect(feed.city).toBe('');
  expect(feed.visibleJobs).toHaveLength(1);
});

test('changing the place takes the reader to the first matching page', async () => {
  state.jobs = rows(70, 0, 't').map(j => ({ ...j, location: 'Austin, TX', geo_us: true }));
  mount();
  await waitFor(() => expect(feed.visibleJobs).toHaveLength(70));
  act(() => feed.setPage(2));
  act(() => feed.setCity('Austin'));
  expect(feed.page).toBe(1);
});

test('a stale board with weekly jobs is readable during its background refresh', async () => {
  state.jobs = rows(2, 3, 'cached');
  state.refreshing = true;
  mount();
  await waitFor(() => expect(screen.getAllByTestId('job-card')).toHaveLength(2));
  expect(feed.recency).toBe('7d');
});

test('provisional matches appear before all scans settle and respect a chosen date', async () => {
  state.jobs = rows(2, 2, 'preview');
  state.loading = state.preview = true;
  mount();
  await waitFor(() => expect(screen.getAllByTestId('job-card')).toHaveLength(2));
  expect(feed.recency).toBe('7d');
  act(() => feed.setRecency('today'));
  expect(screen.queryByTestId('job-card')).not.toBeInTheDocument();
  state.loading = state.preview = false;
  act(() => feed.setSearch('Role'));
  expect(feed.recency).toBe('today');
  expect(feed.visibleJobs).toEqual([]);
});

test('a partial scan waits and an explicit date wins while loading', async () => {
  state.jobs = rows(3, 2, 'w');
  state.loading = true;
  mount();
  await waitFor(() => expect(feed.recencyCounts['7d']).toBe(3));
  expect(feed.recency).toBe('today');
  act(() => feed.setRecency('today'));
  state.loading = false;
  act(() => feed.setSearch('Role'));
  expect(feed.recency).toBe('today');
  expect(feed.visibleJobs).toEqual([]);
});

test('a different specialty today does not block the scanned role this week', async () => {
  const fit = { score_version: 'fit-v2.14', eligibility: 'eligible',
    role_alignment: { tier: 'same_family' } } as const;
  state.jobs = [
    { ...rows(1, 0, 'today')[0], title: 'Frontend Engineer', fit },
    { ...rows(1, 3, 'recent')[0], title: 'Back-end Engineer II', fit },
  ];
  mount();
  await waitFor(() => expect(feed.recency).toBe('7d'));
  expect(feed.visibleJobs.map(j => j.job_id)).toContain('recent0');
  expect(feed.recencyCounts.today).toBe(1);
  act(() => feed.setRecency('today'));
  expect(feed.visibleJobs.map(j => j.job_id)).toEqual(['today0']);
});
