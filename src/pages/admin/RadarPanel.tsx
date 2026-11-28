import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { apiService } from '@/lib/api';
import type { RadarOps, RadarOpsCoverage } from '@/types/radar';

/** "12 minutes ago", "3 hours ago", "2 days ago" from an hour count. */
export function ageText(hours: number): string {
  if (hours < 1) {
    const minutes = Math.max(1, Math.round(hours * 60));
    return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  }
  if (hours < 48) {
    const whole = Math.round(hours);
    return `${whole} ${whole === 1 ? 'hour' : 'hours'} ago`;
  }
  const days = Math.round(hours / 24);
  return `${days} days ago`;
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * The fleet coverage figure. It is shown only with its age, and a missing
 * measurement reads "Unknown": it is never drawn as zero.
 */
function Coverage({ coverage }: { coverage: RadarOpsCoverage | undefined }) {
  const known =
    !!coverage && coverage.available === true && isNumber(coverage.tenants_total) && isNumber(coverage.tenants_refreshed);
  return (
    <section aria-label="Workday coverage" className="rounded-xl border border-border bg-card p-4 shadow-soft">
      <h3 className="text-sm font-semibold text-foreground">Workday coverage</h3>
      {known ? (
        <>
          <p className="mt-2 text-2xl font-semibold tabular-nums text-foreground">
            {coverage.tenants_refreshed!.toLocaleString('en-US')} of {coverage.tenants_total!.toLocaleString('en-US')}
          </p>
          <p className="text-sm text-muted-foreground">
            tenants refreshed in the last {coverage.window_hours ?? 24} hours
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            {isNumber(coverage.age_hours) ? `Measured ${ageText(coverage.age_hours)}.` : 'Measured at an unknown time.'}
            {coverage.stale ? ' This figure is out of date.' : ''}
          </p>
          {(isNumber(coverage.by_browser) || isNumber(coverage.by_crawler)) && (
            <p className="mt-1 text-sm text-muted-foreground">
              Browsers: {isNumber(coverage.by_browser) ? coverage.by_browser.toLocaleString('en-US') : 'unknown'} ·
              Crawler: {isNumber(coverage.by_crawler) ? coverage.by_crawler.toLocaleString('en-US') : 'unknown'}
            </p>
          )}
        </>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Unknown. No measurement has been stored yet.</p>
      )}
    </section>
  );
}

const DAY_OPTIONS = [1, 7, 30] as const;

export function RadarPanel() {
  const [data, setData] = useState<RadarOps | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState<number>(7);
  // Bumped by "Try again" so the effect re-runs the same request.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void apiService.getAdminRadarOps(days).then((res) => {
      if (cancelled) return;
      if (res.error) setError(res.error);
      else setData(res.data ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [attempt, days]);

  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/10 px-4 py-3">
        <p className="text-sm text-destructive">{error}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="space-y-4" role="status" aria-live="polite">
        <span className="sr-only">Loading Radar uploads...</span>
        <div className="h-28 animate-pulse rounded-xl border border-border bg-muted/50" />
        <div className="h-48 animate-pulse rounded-xl border border-border bg-muted/50" />
      </div>
    );
  }

  const rows = data.available ? (data.rows ?? []) : [];
  const unknownBoards = data.available ? (data.unknown_boards ?? []) : [];
  const fleet = data.fleet;
  const sending =
    data.enabled === false || data.ingest_mode === 'off'
      ? 'Uploads are switched off.'
      : data.ingest_mode === 'dry_run'
        ? 'Uploads are checked but not written.'
        : data.contributor_scope === 'all'
          ? 'Every signed-in account can send.'
          : 'Only admins and listed accounts can send.';

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <Coverage coverage={data.coverage} />
        <section aria-label="Sending" className="rounded-xl border border-border bg-card p-4 shadow-soft">
          <h3 className="text-sm font-semibold text-foreground">Sending</h3>
          <p className="mt-2 text-sm text-foreground">{sending}</p>
          {fleet?.paused && (
            <p className="mt-1 text-sm text-destructive">Shared reads are paused after challenges from Workday.</p>
          )}
          {fleet && (isNumber(fleet.leased_now) || isNumber(fleet.parked)) && (
            <p className="mt-1 text-sm text-muted-foreground">
              Boards being read: {isNumber(fleet.leased_now) ? fleet.leased_now : 'unknown'} · Parked:{' '}
              {isNumber(fleet.parked) ? fleet.parked : 'unknown'}
            </p>
          )}
        </section>
      </div>

      <section aria-label="Uploads by account" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-foreground">Uploads by account</h3>
          <div className="flex items-center gap-1" role="group" aria-label="Period">
            {DAY_OPTIONS.map((d) => (
              <Button
                key={d}
                type="button"
                size="sm"
                variant={days === d ? 'default' : 'outline'}
                aria-pressed={days === d}
                onClick={() => setDays(d)}
              >
                {d === 1 ? 'Today' : `${d} days`}
              </Button>
            ))}
          </div>
        </div>
        {!data.available ? (
          <p className="text-sm text-muted-foreground">Uploads could not be read. This is not zero.</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No uploads in this period.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-muted/50 text-caption-sm uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Day (UTC)</th>
                  <th scope="col" className="px-3 py-2 font-medium">Account</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Sent</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">New</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Refreshed</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Too old</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Rejected</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Boards</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.day}|${row.email}|${row.mode}`} className="border-t border-border">
                    <td className="px-3 py-2 tabular-nums">{row.day}</td>
                    <td className="px-3 py-2 break-all">
                      {row.email}
                      {row.mode !== 'on' ? <span className="text-muted-foreground"> (check only)</span> : null}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.sent}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.created}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.touched + row.updated + row.reopened}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.aged_out}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.rejected + row.held}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {row.boards}
                      {row.unknown_boards ? ` (+${row.unknown_boards} unknown)` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {unknownBoards.length > 0 && (
        <section aria-label="Boards not in the registry" className="space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Boards not in the registry</h3>
          <p className="text-sm text-muted-foreground">Seen by browsers, never written. Add the real ones to the catalog.</p>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {unknownBoards.map((board) => (
              <li
                key={`${board.domain}|${board.wd_host}|${board.tenant}|${board.site}`}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <span className="break-all">
                  {board.tenant}.{board.wd_host}.{board.domain}/{board.site}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {board.sightings} {board.sightings === 1 ? 'sighting' : 'sightings'} · {board.postings} jobs
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
