/**
 * Home - daily briefing at `/app/home`.
 *
 * A full-bleed command center (`.page-full`) so a wide monitor is spent on
 * structure, not empty gutters. The reading order is the 9am question order:
 *
 *   0. PAUSED PREVIEW    AutoApplyPreviewBar - a thin glass bar (desktop) /
 *                        swipe strip (mobile) for the on-hold Auto-Apply, read
 *                        only, never live.
 *   1. WHERE DO I STAND? KpiRow (strip) - sent today, pipeline, interview rate,
 *                        readiness. A confident, scannable horizontal rail that
 *                        is now the first thing the user reads.
 *   2. WHAT'S STRONG?    TopMatchesPanel - the best roles scored against this
 *                        resume, filtered to the candidate's own experience
 *                        level (mirrors the "For you" board default). The lead
 *                        of the main content column.
 *   3. SET-UP GAP        ResumeEntryPanel - self-gating; loud when there is no
 *                        base resume, a quiet affordance once there is.
 *   4. WHAT'S CHANGING?  Trend + funnel.
 *   5. WHY?              Recent roles table.
 *
 * The Today-inbox hero ("needs your input") was removed from Home for now; its
 * component and fetch are retained in the repo so the capability can return.
 * The static product-tour tiles (FeatureLaunchpad) were cut earlier for the
 * same reason: Home shows status and the strongest next move, and every
 * surviving panel earns its place by removing a real manual-apply pain.
 *
 * First-run empty Home (upload + continue setup) is only for a settled empty
 * workspace. While dashboard fetches are in flight we keep the real layout and
 * its skeletons - otherwise an unfinished onboarding flag flashes the empty
 * page, then swaps in KPIs/matches and drops Continue workspace setup.
 */
import { computeInsights } from '@/components/tracker/trackerInsights';
import { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { fade } from '@/lib/motion';
import { toTitleCase } from '@/lib/format';
import { requestOnboardingOpen } from '@/components/onboarding/onboarding';
import { useDashboardPanel, readFunnel } from '@/hooks/useDashboardPanel';
import { apiService } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import type { DashboardOverview } from '@/types/overview';
import type { CareerReadiness } from '@/types/career';
import type { PipelineFunnel } from '@/types/pipeline';
import type { TailoringRecord } from '@/types/resume';

// HeroPanel (the Today-inbox "needs your input" block) is intentionally no
// longer mounted on Home - the capability and `apiService.getTodayInbox` are
// retained in the repo so it can return later. See the layout note below.
import { ResumeEntryPanel } from './today/ResumeEntryPanel';
// FeatureLaunchpad (the static product-tour tiles) is intentionally no longer
// rendered on Home - discoverability is covered by the command palette, the
// mobile More sheet, and primary nav. The file is retained for reuse.
import { KpiRow } from './today/KpiCards';
import { ApplicationTrend, ConversionFunnel } from './today/PipelinePanels';
import { RecentActivityPanel } from './today/RecentActivityPanel';
import { TopMatchesPanel } from './today/TopMatchesPanel';
import { summarizeApplicationActivity } from './today/applicationActivity';

interface TodayPageProps {
  userName?: string | null;
}

async function readOverview(): Promise<DashboardOverview | null> {
  const { data } = await apiService.getOverview();
  return typeof data?.applications?.total === 'number' ? data : null;
}

async function readReadiness(): Promise<CareerReadiness | null> {
  const { data } = await apiService.getCareerReadiness();
  return Array.isArray(data?.dimensions) ? data : null;
}

async function readHistory(): Promise<TailoringRecord[] | null> {
  const { data } = await apiService.listTailoringRecords({ view: 'list' });
  return Array.isArray(data?.records) ? data.records : null;
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

/** First name for the greeting. Profile/email local-parts often arrive as
 *  `lavanya`; we title-case so the page does not shout the raw storage form. */
function givenName(raw?: string | null): string {
  const first = raw?.trim().split(/\s+/)[0];
  return first ? toTitleCase(first) : 'there';
}

/** Empty-home layout only after fetches settle and this workspace still has
 *  nothing to brief. Loading must not use this branch - `onboarded === false`
 *  is common for people who already applied / saved roles. */
export function shouldShowFirstRunHome({
  onboarded,
  settled,
  applicationCount,
  countsUnknown,
}: {
  onboarded: boolean | undefined;
  settled: boolean;
  applicationCount: number;
  countsUnknown: boolean;
}): boolean {
  return onboarded === false && settled && !countsUnknown && applicationCount === 0;
}

function ContinueWorkspaceSetup({ className }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() => requestOnboardingOpen()}
      className={cn(
        'rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      Continue workspace setup
    </button>
  );
}

export default function TodayPage({ userName }: TodayPageProps = {}) {
  const { user } = useAuth();
  const reduceMotion = useReducedMotion();
  const summary = useDashboardPanel(readOverview);
  const career = useDashboardPanel(readReadiness);
  const history = useDashboardPanel(readHistory);
  // Only ask for the fallback if there is no usable tracker history.
  const needFunnel = !history.pending && history.failed && !history.value;
  const pipeline = useDashboardPanel(readFunnel, needFunnel);
  const overview = summary.value;
  const readiness = career.value;
  const records = history.value;
  const funnel = pipeline.value;
  const loading = summary.pending || career.pending || history.pending || (needFunnel && pipeline.pending);
  const [refreshAnnouncement, setRefreshAnnouncement] = useState('');
  const load = async () => {
    setRefreshAnnouncement('');
    // This join only controls the announcement. Each result renders independently.
    const results = await Promise.all([
      summary.refresh(), career.refresh(), history.refresh(),
    ]);
    if (!results.includes(undefined)) {
      setRefreshAnnouncement(results.every(Boolean) ? 'Dashboard updated' : 'Some panels could not update.');
    }
  };

  const displayName = userName ?? user?.name ?? user?.email?.split('@')[0] ?? null;
  const name = givenName(displayName);
  const settled = !summary.initial && !history.initial;
  const applicationCount = Math.max(overview?.applications.total ?? 0, records?.length ?? 0);
  const countsUnknown = !overview && !records;
  const activity = useMemo(() => records ? summarizeApplicationActivity(records) : null, [records]);
  // The funnel comes from the SAME rows and the SAME rule as the tracker
  // (every stage an application reached), so Home and Tracker never disagree.
  // The server's funnel stays as the fallback when the rows could not load.
  const shownFunnel = useMemo<PipelineFunnel | null>(() => {
    if (!records) return funnel;
    const ins = computeInsights(records);
    const rate = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
    return {
      stages: [
        { key: 'applied', label: 'Applied', count: ins.applied },
        { key: 'replied', label: 'Heard back', count: ins.replied },
        { key: 'interviewing', label: 'Interview', count: ins.interviewed },
        { key: 'offer', label: 'Offer', count: ins.offers },
      ],
      conversion: {
        applied_to_interview: rate(ins.interviewed, ins.applied),
        interview_to_offer: rate(ins.offers, ins.interviewed),
        applied_to_offer: rate(ins.offers, ins.applied),
      },
      untracked_stages: [],
    };
  }, [records, funnel]);
  const trendState = history.initial ? 'loading' : records ? 'ready' : 'error';
  const funnelState = records ? 'ready' : history.initial || pipeline.initial ? 'loading' : funnel ? 'ready' : 'error';
  const unavailable = [
    summary.failed && 'role counts',
    career.failed && 'career readiness',
    history.failed && 'application history',
    needFunnel && pipeline.failed && 'pipeline',
  ].filter(Boolean);
  const firstRunHome = shouldShowFirstRunHome({
    onboarded: user?.onboarded,
    settled,
    applicationCount,
    countsUnknown,
  });
  const setupOpen = user?.onboarded === false;

  /**
   * Home is opened every day, so it gets the daily-surface budget only: one
   * 200ms opacity fade per zone, no rise and no stagger (a staggered rise
   * took over half a second to settle the last zone). Skeletons occupy the
   * same slots, so there is zero layout shift when data lands. Instant under
   * prefers-reduced-motion. Values come from `@/lib/motion`.
   */
  const zoneFade = fade({ reduce: reduceMotion });

  // First-run empty workspace: one next action, not seven blank panels.
  // The setup overlay sits on top of this (dimmed). This is also what they
  // land on if they close the overlay without finishing.
  if (firstRunHome) {
    return (
      <div className="page-full space-y-8">
        <motion.header {...zoneFade} className="space-y-2">
          <p className="overline leading-none">Home</p>
          <h1 className="text-title font-display text-foreground">
            {greeting()}, {name}
          </h1>
          <p className="max-w-prose text-body text-muted-foreground">
            Add your resume and this home fills in with matches, today's work, and your pipeline.
          </p>
        </motion.header>
        <motion.div {...zoneFade} className="space-y-4">
          <ResumeEntryPanel onUploaded={() => void load()} />
          <p className="text-center text-body-sm text-muted-foreground">
            <ContinueWorkspaceSetup className="hit-target" />
          </p>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="page-full space-y-6">
      {/* The morning band: who, when, and the two things done every day.
          The one dark chapter on the page, same field as the public site. */}
      <motion.header {...zoneFade} className="app-hero rounded-[1.25rem] px-5 py-6 sm:px-8 sm:py-8">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
          <div className="min-w-0 space-y-2">
            <p className="app-hero-muted text-caption font-medium">
              {new Date().toLocaleDateString(undefined, {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
              })}
            </p>
            <h1 className="font-display text-[1.75rem] font-semibold leading-tight break-words text-white sm:text-[2.125rem]">
              {greeting()}, {name}
            </h1>
            <p className="app-hero-muted max-w-prose text-body-sm">
              Find a role, tailor your resume or check for replies in your tracker.
            </p>
          </div>
          <p role="status" aria-live="polite" className="sr-only">
            {refreshAnnouncement}
          </p>
          <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-2.5 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
            <Link to="/app/jobs/for-you" className="app-hero-btn col-span-2">
              See my matches <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link to="/app/resume/tailor" className="app-hero-btn-ghost col-span-2">
              Tailor my resume
            </Link>
            <Link to="/app/apply/tracker" className="app-hero-btn-ghost">
              Open tracker
            </Link>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              aria-label="Refresh dashboard"
              title="Refresh"
              className="app-hero-btn-ghost w-11 !px-0 disabled:opacity-50"
            >
              <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} aria-hidden="true" />
            </button>
          </div>
        </div>
      </motion.header>

      {unavailable.length > 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-2 text-sm">
          <span>Could not update {unavailable.join(', ')}. Previous data is shown where available.</span>
          <button type="button" className="hit-target rounded-md px-2 font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            disabled={loading} onClick={() => void load()}>Retry dashboard</button>
        </div>
      )}

      {setupOpen && (
        <div className="flex flex-col gap-2 rounded-container border border-primary/25 bg-primary/5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <p className="max-w-prose text-body-sm text-muted-foreground">
            Workspace setup is still open. Finish titles, location, and how you apply so this home stays on-target.
          </p>
          <ContinueWorkspaceSetup className="hit-target shrink-0 text-body-sm" />
        </div>
      )}

      {/* Zone 1 - Where do I stand? With the hero gone this is the first thing
          the user reads: a confident, scannable horizontal KPI strip across the
          full width (4-up on lg, 2-up on md, stacked below). */}
      <motion.section {...zoneFade} aria-label="Where you stand">
        <KpiRow
          orientation="grid"
          pending={{ overview: summary.initial, readiness: career.initial, funnel: funnelState === 'loading' }}
          failed={{ overview: !overview && summary.failed, readiness: !readiness && career.failed, funnel: funnelState === 'error' }}
          loading={summary.initial && history.initial && career.initial}
          overview={overview}
          readiness={readiness}
          applicationsToday={activity?.todayCount ?? null}
          funnel={shownFunnel}
        />
      </motion.section>

      {/* Zone 2 - What's strong? The founder's "top jobs on landing", now the
          lead of the command center with the hero gone. It owns its own async
          states off the shared job feed, so it never blocks (or is blocked by)
          the dashboard fetches above. Full width so the matches read as the
          primary surface of the page. */}
      <motion.section {...zoneFade} aria-label="Top matches">
        <TopMatchesPanel />
      </motion.section>

      {/* Resume upload entry point - the primary onboarding action when the
          user has no base resume; a quiet, discoverable affordance once they do. */}
      <motion.div {...zoneFade}>
        <ResumeEntryPanel onUploaded={() => void load()} />
      </motion.div>

      {/* Zone 3 - What's changing? */}
      <motion.section {...zoneFade} aria-label="Trends" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ApplicationTrend
            state={trendState}
            heatmap={activity?.heatmap ?? null}
            undatedCount={activity?.undatedCount ?? 0}
            onRetry={() => void history.refresh()}
          />
        </div>
        <div className="lg:col-span-1">
          <ConversionFunnel
            state={funnelState}
            funnel={shownFunnel}
            onRetry={() => void pipeline.refresh()}
          />
        </div>
      </motion.section>

      {/* Zone 4 - Why? */}
      <motion.section {...zoneFade} aria-label="Recent applications">
        <RecentActivityPanel
          state={trendState}
          applications={activity?.datedRecords ?? null}
          onRetry={() => void history.refresh()}
        />
      </motion.section>
    </div>
  );
}
