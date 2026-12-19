import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import TailorPage from '../../TailorPage';
import { AtsScoreCard } from '../AtsScoreCard';
import { atsFixture } from './atsFixture';

const api = vi.hoisted(() => ({
  listBaseResumes: vi.fn(async () => ({ data: { versions: [{ parse_status: 'parsed', is_active: true }] } })),
  getResumeStatus: vi.fn(async () => ({})),
  tailorResumeWithJDText: vi.fn(),
  saveTailoringRecord: vi.fn(async ({ record_id }) => ({ data: { record_id } })),
  fetchATSScores: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ apiService: api, VERSION_LIMIT_MESSAGE: 'limit' }));
vi.mock('@/hooks/useDailyUsage', () => ({ useDailyUsage: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/feedback/FeedbackWidget', () => ({ useFeedback: () => ({}) }));
vi.mock('@/components/billing/UpgradeModalProvider', () => ({ useUpgrade: () => ({}) }));
vi.mock('../RecentTailored', () => ({ RecentTailored: () => null }));
vi.mock('../StartPreview', () => ({ StartPreview: () => null }));
vi.mock('../ResumePreviewFrame', () => ({ ResumePreviewFrame: () => null }));
vi.mock('../InspectorTabs', () => ({
  InspectorTabs: ({ jdPanel, atsScore }: { jdPanel: ReactNode; atsScore: number | null }) => <>{jdPanel}<output>{atsScore}</output></>,
}));
vi.mock('../JdInputPanel', () => ({
  JdInputPanel: ({ onJdTextChange, onSubmit }: { onJdTextChange: (value: string) => void; onSubmit: () => void }) => (
    <><input aria-label="job" onChange={e => onJdTextChange(e.target.value)} />
      <button onClick={onSubmit}>Run tailoring</button></>
  ),
}));

const response = (record_id: string, overall?: number) => ({
  data: { record_id, jd_analysis: { job_title: 'Developer' }, tailored_resume: { summary: record_id },
    ats_scores: overall == null ? undefined : { overall } },
});

beforeEach(() => { vi.clearAllMocks(); });

async function start() {
  render(<TailorPage />);
  fireEvent.change(await screen.findByLabelText('job'), { target: { value: 'Python developer' } });
  await act(async () => { fireEvent.click(screen.getByText('Run tailoring')); });
}

test('two submissions show their own worker scores without a second job', async () => {
  api.tailorResumeWithJDText.mockResolvedValueOnce(response('a', 79)).mockResolvedValueOnce(response('b', 85));
  await start();
  await screen.findByText('79');
  await act(async () => { fireEvent.click(screen.getByText('Run tailoring')); });
  await screen.findByText('85');
  expect(api.fetchATSScores).not.toHaveBeenCalled();
});

test('starting another job clears the previous score and allows a fresh submission', async () => {
  api.tailorResumeWithJDText.mockResolvedValueOnce(response('a', 79)).mockResolvedValueOnce(response('b', 85));
  await start();
  await screen.findByText('79');
  fireEvent.click(screen.getByRole('button', { name: 'Tailor for another job' }));
  expect(screen.queryByText('79')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('job'), { target: { value: 'Platform engineer' } });
  await act(async () => { fireEvent.click(screen.getByText('Run tailoring')); });
  await screen.findByText('85');
  expect(api.fetchATSScores).not.toHaveBeenCalled();
});

test('older workers without scores trigger a fresh fallback for each run', async () => {
  api.tailorResumeWithJDText.mockResolvedValueOnce(response('a')).mockResolvedValueOnce(response('b'));
  api.fetchATSScores.mockResolvedValueOnce({ data: { ats_scores: { overall: 68 } } })
    .mockResolvedValueOnce({ data: { ats_scores: { overall: 84 } } });
  await start();
  await screen.findByText('68', {}, { timeout: 2000 });
  await act(async () => { fireEvent.click(screen.getByText('Run tailoring')); });
  await screen.findByText('84', {}, { timeout: 2000 });
  await waitFor(() => expect(api.saveTailoringRecord).toHaveBeenLastCalledWith({
    record_id: 'b', ats_scores: { overall: 84 },
  }));
});

test('unavailable score has a reason and can be retried', () => {
  const onRescore = vi.fn();
  const scores = atsFixture({ ats: {
    score: null, band: 'unavailable', version: 'ats-1.1', label: 'Unavailable',
    reason: 'Could not check the PDF.', components: [], deductions: [], caps: [], fixes: [],
    skills: { proven: [], in_projects: [], listed_only: [], missing: [], nice_to_have_missing: [] },
  } });
  render(<AtsScoreCard scores={scores} loading={false} onRescore={onRescore} />);
  expect(screen.getByText('Could not check the PDF.')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Try again'));
  expect(onRescore).toHaveBeenCalledOnce();
});

test('a late score cannot overwrite the next draft or its history', async () => {
  let finish!: (data: unknown) => void;
  api.fetchATSScores.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  api.tailorResumeWithJDText.mockResolvedValueOnce(response('old')).mockResolvedValueOnce(response('new', 82));
  await start();
  await waitFor(() => expect(api.fetchATSScores).toHaveBeenCalledOnce(), { timeout: 2000 });
  await act(async () => { fireEvent.click(screen.getByText('Run tailoring')); });
  await screen.findByText('82');
  await act(async () => { finish({ data: { ats_scores: { overall: 40 } } }); });
  expect(screen.getByText('82')).toBeInTheDocument();
  expect(api.saveTailoringRecord).toHaveBeenCalledTimes(2);
});

test('a fallback waits for its own history id', async () => {
  let finish!: (data: { data: { record_id: string } }) => void;
  api.tailorResumeWithJDText.mockResolvedValueOnce(response(''));
  api.saveTailoringRecord.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  api.fetchATSScores.mockResolvedValueOnce({ data: { ats_scores: { overall: 71 } } });
  await start();
  await screen.findByText('71', {}, { timeout: 2000 });
  expect(api.saveTailoringRecord).toHaveBeenCalledTimes(1);
  await act(async () => { finish({ data: { record_id: 'late' } }); });
  expect(api.saveTailoringRecord).toHaveBeenLastCalledWith({
    record_id: 'late', ats_scores: { overall: 71 },
  });
});

test('the breakdown discloses the rubric version, evidence limits and component notes', () => {
  const scores = atsFixture({ overall: 65, ats: { score: 65, band: 'fair', label: 'Fair', version: 'ats-1.1',
    skills: { proven: [], in_projects: [], listed_only: [], missing: [], nice_to_have_missing: [] },
    components: [{ key: 'impact', label: 'Impact', points: 5, max: 10, note: 'One skill list excluded.' }],
    deductions: [], fixes: [], caps: [{ key: 'must_have', limit: 65, reason: 'Insufficient work evidence.' }],
  } });
  render(<AtsScoreCard scores={scores} loading={false} />);
  fireEvent.click(screen.getByText('How it is scored'));
  expect(screen.getByText(/ats-1.1/)).toBeInTheDocument();
  expect(screen.getByText('One skill list excluded.')).toBeInTheDocument();
  expect(screen.getByText('Insufficient work evidence.')).toHaveTextContent('Maximum 65/100');
});
