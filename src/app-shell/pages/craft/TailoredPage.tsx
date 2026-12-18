/**
 * TailoredPage - the tailoring history browser in the Craft section
 * (lazy-mounted at /app/resume/tailored).
 *
 * Originally extracted from the ResumeParser monolith's
 * `TailoredResumesTab` for the app shell. Self-fetching + prop-less: it lists
 * one page of tailoring sessions at a time with server-side filtering,
 * quick presets, an advanced drawer, per-version PDF/DOCX download, set-current,
 * version-diff compare, and a legacy "earlier downloads" drawer.
 *
 * Fully on the design system's semantic tokens; monolith inline-SVG icons were
 * swapped for lucide equivalents (ChevronDown / FileDown / Sparkles / Trash2).
 */
import { Fragment, useState, useEffect, useCallback, useMemo, useRef, Suspense, lazy } from 'react';
import { toast } from 'sonner';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CalendarDays,
  CalendarRange,
  ChevronDown,
  FileCheck2,
  FileDown,
  Flame,
  MessagesSquare,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Wrench,
  X,
  Zap,
  Loader2,
  type LucideIcon,
} from 'lucide-react';
import { apiService } from '@/lib/api';
import { atsOverall } from '@/lib/atsScores';
import { isTrimmedOutcome, resumeTrimDescription } from '@/lib/resumeLayoutSpec';
import { formatDate } from '@/components/resume/ResumeDashboard';
import type { SavedAtsScore, TailoringRecord, TailoringVersion } from '@/types/resume';
import type { HistoryPreset, TailoringHistoryQuery } from '@/types/tailoringHistory';
import { useTailoringHistory } from './useTailoringHistory';
import { Skeleton } from '@/components/ui/skeleton';
import { PanelError } from '@/app-shell/pages/today/primitives';
import { Button } from '@/components/ui/button';
import { appPath } from '@/app-shell/nav.config';
import { scoreTone } from './tailor/primitives';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

const VersionDiffViewer = lazy(() => import('@/components/resume/VersionDiffViewer'));

type SortKey = 'newest' | 'oldest' | 'ats';

/** The quick filters appear once the list is longer than this. */
const PRESETS_FROM = 6;

const sourceBadge: Record<TailoringVersion['source'], { label: string; cls: string }> = {
  initial: { label: 'Initial', cls: 'bg-primary/10 text-primary border-primary/25' },
  regenerated: { label: 'Regenerated', cls: 'bg-info/10 text-info border-info/25' },
  edited: { label: 'Edited', cls: 'bg-warning/10 text-warning border-warning/25' },
};

function canRecoverScore(score?: SavedAtsScore | null): boolean {
  return score == null || (score.overall == null && score.overall_unavailable === true &&
    score.schema_version !== 3 && score.schema_version !== 4 && score.assessment_version !== 'assessment-v2');
}

function atsColor(score?: number): string {
  if (score === undefined || score === null) return 'text-muted-foreground';
  // One score scale across Resume: the shared 80/60 bands.
  return scoreTone(score).text;
}

function FilterInput({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 min-w-0">
      <span className="text-caption-sm font-semibold uppercase tracking-wider text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

// Status tones match the tracker's STATUSES table so a status reads the
// same everywhere: draft/withdrawn=muted, applied=primary,
// interviewing=brand-to, offer=success, rejected=destructive, ghosted=warning.
const STATUS_CHIP: Record<string, { label: string; cls: string }> = {
  draft:        { label: 'Draft',        cls: 'bg-muted text-muted-foreground border-border' },
  applied:      { label: 'Applied',      cls: 'bg-primary/10 text-primary border-primary/25' },
  interviewing: { label: 'Interviewing', cls: 'bg-info/10 text-info border-info/25' },
  offer:        { label: 'Offer',        cls: 'bg-success/10 text-success border-success/25' },
  rejected:     { label: 'Rejected',     cls: 'bg-destructive/10 text-destructive border-destructive/25' },
  ghosted:      { label: 'Ghosted',      cls: 'bg-warning/10 text-warning border-warning/25' },
  withdrawn:    { label: 'Withdrawn',    cls: 'bg-muted text-muted-foreground border-border' },
};

export default function TailoredPage() {
  const [downloading, setDownloading] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState<string | null>(null);
  const [scoring, setScoring] = useState<string | null>(null);
  const [settingCurrent, setSettingCurrent] = useState<string | null>(null);
  const [diffRecord, setDiffRecord] = useState<TailoringRecord | null>(null);
  // Destructive deletes are confirmed through an AlertDialog (never
  // window.confirm).
  const [pendingDelete, setPendingDelete] = useState<
    { id: string; label: string } | null
  >(null);

  // Filters
  const [search, setSearch] = useState('');
  const [companyFilter, setCompanyFilter] = useState<string>('');
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [atsMin, setAtsMin] = useState<number>(0);
  const [hasRegensOnly, setHasRegensOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [sortKey, setSortKey] = useState<SortKey>('newest');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // Presets and their counts are evaluated across the full history on the server.
  const [quickPreset, setQuickPreset] = useState<HistoryPreset | null>(null);

  const [debouncedText, setDebouncedText] = useState({ search: '', company: '', role: '' });
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedText({
      search: search.trim(), company: companyFilter.trim(), role: roleFilter.trim(),
    }), 300);
    return () => window.clearTimeout(timer);
  }, [search, companyFilter, roleFilter]);

  const query = useMemo<TailoringHistoryQuery>(() => ({
    q: debouncedText.search || undefined,
    company: debouncedText.company || undefined,
    role: debouncedText.role || undefined,
    status: statusFilter === 'all' ? undefined : statusFilter,
    date_from: dateFrom || undefined, date_to: dateTo || undefined,
    ats_min: atsMin > 0 ? atsMin : undefined,
    multi_version: hasRegensOnly || undefined,
    preset: quickPreset || undefined,
    sort: sortKey,
  }), [debouncedText, statusFilter, dateFrom, dateTo, atsMin, hasRegensOnly, quickPreset, sortKey]);
  const {
    records, setRecords, total, summary, nextCursor, loading, loadingMore,
    error, moreError, loadMore, reload: fetchAll,
  } = useTailoringHistory(query);
  const presetCounts = summary?.presets || {
    week: 0, month: 0, highAts: 0, needsWork: 0, multiVersion: 0, offers: 0, interviewing: 0, pending: 0,
  };

  const applyPreset = useCallback((key: HistoryPreset) => {
    setDateFrom(''); setDateTo(''); setAtsMin(0); setHasRegensOnly(false); setStatusFilter('all');
    if (key === 'highAts' || key === 'needsWork') setSortKey('ats');
    setQuickPreset(key);
  }, []);

  // Active filter chips - described by a label + a clear callback each
  const activeChips = useMemo(() => {
    const chips: { key: string; label: string; clear: () => void }[] = [];
    if (search.trim()) chips.push({ key: 'search', label: `"${search.trim()}"`, clear: () => setSearch('') });
    if (companyFilter) chips.push({ key: 'company', label: companyFilter, clear: () => setCompanyFilter('') });
    if (roleFilter) chips.push({ key: 'role', label: roleFilter, clear: () => setRoleFilter('') });
    if (statusFilter !== 'all') {
      const nice = STATUS_CHIP[statusFilter]?.label || statusFilter;
      chips.push({ key: 'status', label: nice, clear: () => setStatusFilter('all') });
    }
    if (dateFrom || dateTo) {
      chips.push({ key: 'date', label: `${dateFrom || '...'} to ${dateTo || '...'}`, clear: () => { setDateFrom(''); setDateTo(''); } });
    }
    if (atsMin > 0) chips.push({ key: 'ats', label: `ATS score ${atsMin}+`, clear: () => setAtsMin(0) });
    if (hasRegensOnly) chips.push({ key: 'regens', label: 'Multi-version', clear: () => setHasRegensOnly(false) });
    if (quickPreset) {
      const names: Record<HistoryPreset, string> = {
        week: 'This week', month: 'Last 30 days', highAts: 'ATS score 80+', needsWork: 'Needs work',
        multiVersion: 'Multi-version', offers: 'Offers', interviewing: 'Interviewing', pending: 'Due soon',
      };
      chips.push({ key: 'preset', label: names[quickPreset], clear: () => setQuickPreset(null) });
    }
    return chips;
  }, [search, companyFilter, roleFilter, statusFilter, dateFrom, dateTo, atsMin, hasRegensOnly, quickPreset]);

  const resetFilters = useCallback(() => {
    setSearch(''); setCompanyFilter(''); setRoleFilter(''); setStatusFilter('all');
    setDateFrom(''); setDateTo(''); setAtsMin(0); setHasRegensOnly(false); setSortKey('newest');
    setQuickPreset(null);
  }, []);

  // When a record is expanded for the first time, lazy-fetch the full record
  // so we have jd_text + version bodies available for download/reference.
  const [jdOpenFor, setJdOpenFor] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (loading) {
      setExpanded(new Set());
      setJdOpenFor(new Set());
    }
  }, [loading]);
  const toggleExpanded = useCallback(async (id: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    const rec = records.find(r => r.record_id === id);
    if (rec && rec.jd_text === undefined) {
      const full = await apiService.getTailoringRecord(id);
      if (full.data?.record) {
        setRecords(prev => prev.map(r => r.record_id === id ? { ...r, ...full.data!.record } : r));
      }
    }
  }, [records]);
  // `?open=<record_id>` (from the recent strip on Tailor): open that resume
  // and bring it into view once, as soon as it is in the list.
  const [searchParams, setSearchParams] = useSearchParams();
  const openParam = searchParams.get('open');
  const openedFromLink = useRef<string | null>(null);
  useEffect(() => {
    if (!openParam || loading || openedFromLink.current === openParam) return;
    if (!records.some(r => r.record_id === openParam)) return;
    openedFromLink.current = openParam;
    if (!expanded.has(openParam)) void toggleExpanded(openParam);
    window.setTimeout(() => {
      document.getElementById(`record-${openParam}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    const next = new URLSearchParams(searchParams);
    next.delete('open');
    setSearchParams(next, { replace: true });
  }, [openParam, loading, records, expanded, toggleExpanded, searchParams, setSearchParams]);
  const toggleJd = useCallback((id: string) => {
    setJdOpenFor(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);
  const copyJd = useCallback(async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.success('Job description copied'); }
    catch { toast.error("Couldn't copy"); }
  }, []);

  const handleDownloadVersion = useCallback(async (
    rec: TailoringRecord,
    version: TailoringVersion,
    fmt: 'pdf' | 'docx',
  ) => {
    const key = `${rec.record_id}-${version.version_id}-${fmt}`;
    setDownloading(key);
    // Need the full tailored_resume JSON - fetch if we don't have it
    let tailored = (version as any).tailored_resume;
    if (!tailored) {
      const fullResp = await apiService.getTailoringRecord(rec.record_id);
      if (fullResp.error || !fullResp.data?.record) {
        setDownloading(null);
        toast.error("Couldn't load that version");
        return;
      }
      const full = fullResp.data.record as TailoringRecord;
      const v = full.versions?.find(vv => vv.version_id === version.version_id);
      tailored = (v as any)?.tailored_resume;
      if (!tailored) {
        setDownloading(null);
        toast.error("Couldn't find that version");
        return;
      }
    }
    const r = await apiService.downloadTailoredResume(
      tailored,
      (rec.jd_analysis || {}) as any,
      fmt,
      {
        recordId: rec.record_id,
        versionId: version.version_id,
        source: version.source,
        autoSaveOnEdit: false,
      },
    );
    setDownloading(null);
    if (r.error) { toast.error("Couldn't download that file", { description: r.error }); return; }
    if (r.data) {
      const u = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = u; a.download = r.filename || `resume.${fmt}`;
      a.click(); URL.revokeObjectURL(u);
      if (isTrimmedOutcome(r.outcome)) {
        toast.warning('Some content was trimmed to fit the page', {
          description: resumeTrimDescription(r.dropped?.length || 0),
        });
      } else {
        toast.success(`Downloaded ${fmt.toUpperCase()}`);
      }
      // Refresh only this record; preserve the loaded pages and filters.
      const refreshed = await apiService.getTailoringRecord(rec.record_id);
      if (refreshed.data?.record) {
        setRecords(previous => previous.map(row => row.record_id === rec.record_id ? refreshed.data!.record : row));
      }
    }
  }, [setRecords]);

  // The row's own Download: the version in use, as PDF, without expanding.
  const [downloadingRow, setDownloadingRow] = useState<string | null>(null);
  const handleDownloadCurrent = useCallback(async (rec: TailoringRecord) => {
    setDownloadingRow(rec.record_id);
    try {
      let full = rec;
      if (!rec.versions?.length) {
        const resp = await apiService.getTailoringRecord(rec.record_id);
        if (resp.error || !resp.data?.record) {
          toast.error("Couldn't load this resume");
          return;
        }
        full = resp.data.record as TailoringRecord;
      }
      const ordered = (full.versions || []).slice().sort((a, b) => b.version_number - a.version_number);
      const current = ordered.find(v => v.version_id === full.current_version_id) ?? ordered[0];
      if (!current) {
        toast.error('This resume has no saved version to download yet');
        return;
      }
      await handleDownloadVersion(full, current, 'pdf');
    } finally {
      setDownloadingRow(null);
    }
  }, [handleDownloadVersion]);

  const recoverScore = async (id: string, versionId: string) => {
    setScoring(id);
    try {
      const { data, error } = await apiService.recoverTailoringScore(id, versionId);
      const overall = data?.ats_scores?.overall;
      if (!data?.saved || typeof overall !== 'number') {
        toast.error(error || data?.ats_scores?.ats?.reason || 'Could not save the score. Refresh history and retry.');
        return;
      }
      setRecords(rows => rows.map(row => {
        if (row.record_id !== id || row.current_version_id !== versionId) return row;
        return {
          ...row, ats_scores: { overall },
          versions: row.versions?.map(v => v.version_id === versionId ? { ...v, ats_scores: { overall } } : v),
        };
      }));
    } catch {
      toast.error('Could not calculate the score. Please try again.');
    } finally {
      setScoring(null);
    }
  };

  const handleSetCurrent = useCallback(async (recordId: string, versionId: string) => {
    setSettingCurrent(versionId);
    const resp = await apiService.setCurrentResumeVersion(recordId, versionId);
    setSettingCurrent(null);
    if (resp.error) { toast.error("Couldn't make that the current version"); return; }
    toast.success('Marked as current version');
    setRecords(prev => prev.map(r =>
      r.record_id === recordId ? {
        ...r, current_version_id: versionId,
        ats_scores: r.versions?.find(v => v.version_id === versionId)?.ats_scores ?? null,
      } : r,
    ));
  }, []);

  const handleDeleteRecord = useCallback(async (recordId: string) => {
    setDeleting(recordId);
    const resp = await apiService.deleteTailoringRecord(recordId);
    setDeleting(null);
    if (resp.error) {
      // 502 deletion_pending: some generated files could not be removed yet;
      // the backend queued the record for automatic cleanup. Keep the row  - 
      // never remove it optimistically.
      const payload = resp.errorPayload as
        | { error?: string; deletion_pending?: boolean }
        | undefined;
      if (
        resp.status === 502 &&
        (payload?.error === 'deletion_pending' || payload?.deletion_pending)
      ) {
        toast.info('Cleanup in progress', {
          description:
            'Some files could not be removed yet. This record is queued for cleanup and will be deleted automatically.',
        });
        return;
      }
      toast.error("Couldn't delete that");
      return;
    }
    toast.success('Record deleted');
    fetchAll();
  }, [fetchAll]);

  const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';
  const selectCls = `w-full min-h-11 px-2.5 py-1.5 rounded-control bg-muted border border-border text-xs text-foreground ${focusRing}`;
  const inputCls = selectCls;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-display text-h2 text-foreground">Tailored resumes</h2>
          <p className="text-caption text-muted-foreground">
            {total} tailored resume{total === 1 ? '' : 's'}
            {records.length < total ? ` · showing ${records.length}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={fetchAll}
          className={`inline-flex min-h-11 items-center gap-1.5 text-xs px-3 rounded-control text-muted-foreground hover:text-foreground hover:bg-muted transition-colors ${focusRing}`}
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Refresh
        </button>
      </header>

      {/* Filter bar - chip-based with smart presets + applied-filter chips */}
      {(
        <div className="rounded-container border border-border surface overflow-hidden">
          {/* Row 1 - search + sort */}
          <div className="px-4 py-3 flex items-center gap-3 flex-wrap">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
              <input
                value={search}
                maxLength={200}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search role, company, required skills..."
                aria-label="Search tailored resumes"
                className={`w-full h-11 pl-9 pr-11 rounded-control bg-background border border-border text-sm text-foreground placeholder:text-muted-foreground transition-all ${focusRing}`}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className={`absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-control text-muted-foreground hover:text-foreground ${focusRing}`}
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-1" role="group" aria-label="Sort order">
              {([
                ['newest', 'Newest'],
                ['oldest', 'Oldest'],
                ['ats', 'ATS score'],
              ] as [SortKey, string][]).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSortKey(k)}
                  aria-pressed={sortKey === k}
                  className={`min-h-11 px-3 rounded-control text-xs font-medium transition-all ${focusRing} ${
                    sortKey === k
                      ? 'bg-primary/15 text-primary ring-1 ring-primary/30'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                  }`}
                >{lbl}</button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setAdvancedOpen(o => !o)}
              aria-expanded={advancedOpen}
              aria-controls="advanced-filters"
              className={`inline-flex min-h-11 items-center gap-1 text-xs font-medium px-3 rounded-control transition-all ${focusRing} ${
                advancedOpen
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
            >
              {advancedOpen ? 'Fewer filters' : 'More filters'}
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
          </div>

          {/* Row 2 - quick-preset chips with live counts. Offered once there
              is enough to filter: six chips above three rows was more
              controls than content. */}
          {((summary?.total ?? total) > PRESETS_FROM || quickPreset) && (
          <div className="px-4 py-2.5 flex items-center gap-2 overflow-x-auto border-t border-border">
            <span className="text-caption-sm font-semibold uppercase tracking-wider text-muted-foreground shrink-0">Show only</span>
            {([
              // Eight presets read as one undifferentiated row, so they are
              // grouped by what they filter on (time, score, stage, versions)
              // with a hairline between groups. Order and behaviour unchanged.
              { k: 'week',          label: 'This week',      count: presetCounts.week,         icon: CalendarDays,   group: 'time' },
              { k: 'month',         label: 'Last 30 days',   count: presetCounts.month,        icon: CalendarRange,  group: 'time' },
              { k: 'highAts',       label: 'ATS score 80+',      count: presetCounts.highAts,  icon: Sparkles,       group: 'score' },
              { k: 'needsWork',     label: 'Needs work',     count: presetCounts.needsWork,    icon: Wrench,         group: 'score' },
              { k: 'interviewing',  label: 'Interviewing',   count: presetCounts.interviewing, icon: MessagesSquare, group: 'stage' },
              { k: 'offers',        label: 'Offers',         count: presetCounts.offers,       icon: Flame,          group: 'stage' },
              { k: 'pending',       label: 'Due soon',       count: presetCounts.pending,      icon: Zap,            group: 'stage' },
              { k: 'multiVersion',  label: 'Revised',        count: presetCounts.multiVersion, icon: RefreshCw,      group: 'versions' },
            ] as { k: HistoryPreset; label: string; count: number; icon: LucideIcon; group: string }[])
              // A preset that would show nothing is not offered: eight chips
              // with half of them greyed out at zero read as a broken toolbar.
              .filter((p) => p.count > 0 || quickPreset === p.k)
              .map((p, i, all) => {
              const active = quickPreset === p.k;
              const dim = p.count === 0;
              const Icon = p.icon;
              const newGroup = i > 0 && all[i - 1].group !== p.group;
              return (
                <Fragment key={p.k}>
                {newGroup && <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border" />}
                <button
                  type="button"
                  onClick={() => active ? (resetFilters()) : applyPreset(p.k)}
                  disabled={dim && !active}
                  aria-pressed={active}
                  className={`group relative shrink-0 inline-flex min-h-11 items-center gap-1.5 px-3 rounded-full text-xs tracking-wide font-medium border transition-all ${focusRing} ${
                    active
                      ? 'bg-primary text-primary-foreground border-transparent shadow-soft'
                      : dim
                      ? 'bg-muted/50 text-muted-foreground border-border cursor-not-allowed'
                      : 'bg-card text-muted-foreground border-border hover:border-primary/40 hover:bg-primary/5'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{p.label}</span>
                  <span className={`px-1.5 py-0.5 rounded-full text-xs font-bold tabular-nums ${
                    active ? 'bg-primary-foreground/25 text-primary-foreground' : dim ? 'bg-muted text-muted-foreground' : 'bg-muted text-muted-foreground group-hover:bg-primary/20 group-hover:text-primary'
                  }`}>{p.count}</span>
                </button>
                </Fragment>
              );
            })}
          </div>

          )}

          {/* Row 3 - applied-filter chips, shown only while a filter is on */}
          {activeChips.length > 0 && (
            <div className="px-4 py-2.5 flex items-center gap-2 flex-wrap border-t border-border">
              <span className="text-caption-sm font-semibold uppercase tracking-wider text-muted-foreground shrink-0">Filtered by</span>
              {activeChips.map(c => (
                <button
                  key={c.key}
                  type="button"
                  onClick={c.clear}
                  aria-label={`Remove filter: ${c.label}`}
                  className={`inline-flex min-h-11 items-center gap-1.5 px-3 rounded-full text-xs tracking-wide bg-primary/10 text-primary border border-primary/25 hover:bg-primary/20 transition-colors ${focusRing}`}
                >
                  {c.label}
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              ))}
              <button onClick={resetFilters} className={`min-h-11 px-2 rounded-control text-xs text-muted-foreground hover:text-destructive ml-1 ${focusRing}`}>
                Clear all
              </button>
              <div className="flex-1" />
              <span className="text-xs text-muted-foreground">
                <b className="text-foreground">{records.length}</b> of {total}
              </span>
            </div>
          )}

          {/* Advanced drawer (collapsible) */}
          {advancedOpen && (
            <div id="advanced-filters" className="px-4 pb-4 pt-1 border-t border-border grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 bg-muted/30">
              <FilterInput label="Company">
                <input value={companyFilter} onChange={e => setCompanyFilter(e.target.value)}
                  placeholder="Any company" maxLength={200} className={inputCls} />
              </FilterInput>
              <FilterInput label="Role">
                <input value={roleFilter} onChange={e => setRoleFilter(e.target.value)}
                  placeholder="Any role" maxLength={200} className={inputCls} />
              </FilterInput>
              <FilterInput label="Status">
                <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className={selectCls}>
                  <option value="all">Any status</option>
                  {Object.entries(STATUS_CHIP).map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
                </select>
              </FilterInput>
              <FilterInput label={atsMin > 0 ? `ATS score ${atsMin}+` : 'Minimum ATS score'}>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={0} max={100} step={5}
                    value={atsMin}
                    onChange={e => setAtsMin(Number(e.target.value))}
                    className="flex-1 accent-primary"
                  />
                  <span className="text-caption-sm tabular-nums text-muted-foreground w-8 text-right">{atsMin}</span>
                </div>
              </FilterInput>
              <FilterInput label="From">
                <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className={inputCls} />
              </FilterInput>
              <FilterInput label="To">
                <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className={inputCls} />
              </FilterInput>
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-caption-sm font-semibold uppercase tracking-wider text-muted-foreground">Options</span>
                <label className="inline-flex min-h-11 items-center gap-1.5 text-xs text-foreground cursor-pointer select-none px-2.5 py-1.5 rounded-control bg-muted border border-border">
                  <input type="checkbox" checked={hasRegensOnly} onChange={e => setHasRegensOnly(e.target.checked)} className="accent-primary" />
                  Multi-version only
                </label>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Records */}
      {loading ? (
        <div role="status" aria-label="Loading tailored resumes" className="space-y-3">
          <Skeleton className="h-20 rounded-container" />
          <Skeleton className="h-20 rounded-container" />
        </div>
      ) : error ? (
        <PanelError title="Couldn't load your tailored resumes" body={error} onRetry={fetchAll} />
      ) : records.length === 0 && summary?.total === 0 ? (
        <div className="rounded-container border border-dashed border-border bg-muted/30 p-10 text-center">
          <Sparkles className="w-8 h-8 text-muted-foreground mx-auto mb-3" />
          <p className="text-sm font-medium text-foreground">No tailored resumes yet</p>
          <p className="mx-auto mt-1 max-w-prose text-xs text-muted-foreground">
            Tailor your resume for a job and it is saved here, ready to download again.
          </p>
          <Button asChild className="mt-4 min-h-11">
            <Link to={appPath('resume', 'tailor')}>Tailor a resume</Link>
          </Button>
        </div>
      ) : records.length === 0 ? (
        <div className="rounded-container border border-dashed border-border bg-muted/30 p-8 text-center">
          <p className="text-sm text-foreground">No matches for the current filters.</p>
          <button type="button" onClick={resetFilters} className={`hit-target mt-2 rounded text-xs font-medium text-primary underline-offset-2 hover:underline ${focusRing}`}>Clear filters</button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {records.map(rec => {
            const title = rec.jd_analysis?.job_title || 'Untitled role';
            const company = rec.jd_analysis?.company;
            const ats = atsOverall(rec.ats_scores);
            const isOpen = expanded.has(rec.record_id);
            const versions = (rec.versions || []).slice().sort((a, b) => b.version_number - a.version_number);
            const currentId = rec.current_version_id || versions[0]?.version_id;
            return (
              <div key={rec.record_id} id={`record-${rec.record_id}`} className="scroll-mt-24 rounded-container border border-border bg-card shadow-soft overflow-hidden">
                <div className="px-4 py-2 flex items-center gap-2 hover:bg-muted/50 transition-colors">
                  <button
                    type="button"
                    onClick={() => toggleExpanded(rec.record_id)}
                    aria-expanded={isOpen}
                    className={`flex min-h-11 items-center gap-3 min-w-0 flex-1 text-left rounded-control ${focusRing}`}
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-control bg-primary/10 text-primary" aria-hidden="true">
                      <FileCheck2 className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground truncate">
                        {title}{company && company !== 'Not specified' ? ` · ${company}` : ''}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                        <span>{formatDate(rec.created_at || '')}</span>
                        <span>·</span>
                        <span>{versions.length} version{versions.length === 1 ? '' : 's'}</span>
                        {(rec.base_selection?.filename || rec.base_resume_filename) && (
                          <>
                            <span>·</span>
                            <span title="The resume this was tailored from">
                              from {rec.base_selection?.filename || rec.base_resume_filename}
                            </span>
                          </>
                        )}
                        {typeof ats === 'number' && (
                          <>
                            <span>·</span>
                            <span className={`font-semibold ${atsColor(ats)}`}>ATS score {ats}</span>
                          </>
                        )}
                        {(() => {
                          const s = rec.application?.status || 'draft';
                          const chip = STATUS_CHIP[s];
                          if (!chip) return null;
                          return (
                            <span className={`px-1.5 py-0.5 rounded border text-xs tracking-wide font-semibold ${chip.cls}`}>
                              {chip.label}
                            </span>
                          );
                        })()}
                        {rec.interview_prep?.generated_at && (
                          <span className="px-1.5 py-0.5 rounded border text-xs tracking-wide bg-success/10 text-success border-success/20">
                            Prep ready
                          </span>
                        )}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground">
                      <span className="hidden sm:inline">{isOpen ? 'Hide versions' : 'Versions and job'}</span>
                      <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </span>
                  </button>
                  <button
                    type="button"
                    title="Download the current version as PDF"
                    aria-label={`Download resume for ${title} as PDF`}
                    disabled={downloadingRow === rec.record_id}
                    onClick={() => void handleDownloadCurrent(rec)}
                    className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-control border border-border bg-background px-3 text-xs font-semibold text-foreground hover:border-primary/40 hover:text-primary transition-colors disabled:opacity-60 ${focusRing}`}
                  >
                    {downloadingRow === rec.record_id ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <FileDown className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">Download</span>
                  </button>
                  <button
                    type="button"
                    title="Delete this tailored resume"
                    aria-label={`Delete tailoring record: ${title}`}
                    disabled={deleting === rec.record_id}
                    onClick={() => setPendingDelete({ id: rec.record_id, label: title })}
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50 ${focusRing}`}
                  >
                    {deleting === rec.record_id ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {isOpen && (
                  <div className="border-t border-border px-4 py-3 space-y-3">
                    {/* Job description panel - always show key analysis facts; JD text lazy-fetched + collapsible */}
                    <div className="rounded-control border border-border bg-muted/30 p-3">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="text-caption-sm font-semibold uppercase tracking-wider text-muted-foreground">
                          Job description
                        </span>
                        <div className="flex items-center gap-1">
                          {rec.jd_text ? (
                            <button
                              onClick={() => copyJd(rec.jd_text || '')}
                              className={`min-h-11 text-xs px-2.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted ${focusRing}`}
                            >Copy</button>
                          ) : null}
                          {rec.jd_text ? (
                            <button
                              onClick={() => toggleJd(rec.record_id)}
                              aria-expanded={jdOpenFor.has(rec.record_id)}
                              aria-controls={`jd-text-${rec.record_id}`}
                              className={`min-h-11 text-xs px-2.5 rounded text-primary hover:bg-primary/10 ${focusRing}`}
                            >{jdOpenFor.has(rec.record_id) ? 'Hide job description' : 'View job description'}</button>
                          ) : (
                            <span role="status" aria-live="polite" className="text-xs text-muted-foreground italic">
                              Loading job description...
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1 text-caption-sm">
                        <div><span className="text-muted-foreground">Role: </span><span className="text-foreground">{rec.jd_analysis?.job_title || 'Not listed'}</span></div>
                        <div><span className="text-muted-foreground">Company: </span><span className="text-foreground">{rec.jd_analysis?.company && rec.jd_analysis.company !== 'Not specified' ? rec.jd_analysis.company : 'Not listed'}</span></div>
                        {rec.jd_analysis?.location && (
                          <div><span className="text-muted-foreground">Location: </span><span className="text-foreground">{rec.jd_analysis.location}</span></div>
                        )}
                        {rec.jd_analysis?.seniority && (
                          <div><span className="text-muted-foreground">Seniority: </span><span className="text-foreground">{rec.jd_analysis.seniority}</span></div>
                        )}
                      </div>
                      {rec.jd_analysis?.required_skills && rec.jd_analysis.required_skills.length > 0 && (
                        <div className="mt-2">
                          <span className="text-caption-sm text-muted-foreground">Required skills: </span>
                          <div className="inline-flex flex-wrap gap-1 mt-0.5">
                            {rec.jd_analysis.required_skills.slice(0, 20).map((s, si) => (
                              <span key={si} className="px-1.5 py-0.5 rounded text-caption-sm bg-primary/10 text-primary border border-primary/15">{s}</span>
                            ))}
                            {rec.jd_analysis.required_skills.length > 20 && (
                              <span className="text-caption-sm text-muted-foreground self-center">+{rec.jd_analysis.required_skills.length - 20}</span>
                            )}
                          </div>
                        </div>
                      )}
                      {jdOpenFor.has(rec.record_id) && rec.jd_text && (
                        <div id={`jd-text-${rec.record_id}`} className="mt-2 max-h-64 overflow-y-auto rounded-control bg-background border border-border p-2.5">
                          <pre className="text-caption-sm text-foreground whitespace-pre-wrap font-sans leading-relaxed">{rec.jd_text}</pre>
                        </div>
                      )}
                    </div>

                    {currentId && canRecoverScore(rec.ats_scores) && canRecoverScore(versions.find(v => v.version_id === currentId)?.ats_scores) && (
                      <button
                        type="button"
                        disabled={scoring !== null || settingCurrent !== null}
                        onClick={() => recoverScore(rec.record_id, currentId)}
                        className={`min-h-11 px-3 rounded-control text-sm font-medium text-primary hover:bg-primary/10 disabled:opacity-50 ${focusRing}`}
                      >
                        {scoring === rec.record_id ? 'Scoring saved resume...' : 'Calculate ATS score'}
                      </button>
                    )}
                    {versions.length >= 2 && (
                      <div className="flex items-center justify-end">
                        <button
                          onClick={() => setDiffRecord(rec)}
                          className={`min-h-11 text-xs px-3 rounded-control text-primary hover:bg-primary/10 border border-primary/25 ${focusRing}`}
                        >
                          Compare versions
                        </button>
                      </div>
                    )}
                    {versions.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No versions yet. Open the record in the Tailor tab.</p>
                    ) : null}
                    {versions.map(v => {
                      const isCurrent = v.version_id === currentId;
                      const cacheP = v.files?.pdf;
                      const cacheD = v.files?.docx;
                      const dlPdfKey = `${rec.record_id}-${v.version_id}-pdf`;
                      const dlDocxKey = `${rec.record_id}-${v.version_id}-docx`;
                      const badge = sourceBadge[v.source];
                      const vAts = atsOverall(v.ats_scores);
                      return (
                        <div key={v.version_id} className="rounded-control border border-border bg-muted/30 px-3 py-2.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-foreground">v{v.version_number}</span>
                            <span className={`text-xs tracking-wide px-1.5 py-0.5 rounded border ${badge.cls}`}>{badge.label}</span>
                            {isCurrent && <span className="text-xs tracking-wide px-1.5 py-0.5 rounded bg-success/15 text-success border border-success/25">Current</span>}
                            {typeof vAts === 'number' && (
                              <span className={`text-xs font-medium ${atsColor(vAts)}`}>ATS score {vAts}</span>
                            )}
                            <span className="text-xs text-muted-foreground ml-auto">{formatDate(v.created_at)}</span>
                          </div>
                          {v.user_feedback && (
                            <p className="mt-1.5 text-xs italic text-muted-foreground line-clamp-2">"{v.user_feedback}"</p>
                          )}
                          <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                            <button
                              onClick={() => handleDownloadVersion(rec, v, 'pdf')}
                              disabled={downloading !== null}
                              className={`inline-flex min-h-11 items-center gap-1.5 px-3 rounded-control text-xs font-medium bg-primary text-primary-foreground hover:bg-primary-hover disabled:opacity-50 transition-colors ${focusRing}`}
                            >
                              <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                              {downloading === dlPdfKey ? 'Preparing...' : cacheP ? 'PDF' : 'PDF (render)'}
                            </button>
                            <button
                              onClick={() => handleDownloadVersion(rec, v, 'docx')}
                              disabled={downloading !== null}
                              className={`inline-flex min-h-11 items-center gap-1.5 px-3 rounded-control text-xs font-medium text-foreground bg-card border border-border hover:bg-muted disabled:opacity-50 transition-colors ${focusRing}`}
                            >
                              <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                              {downloading === dlDocxKey ? 'Preparing...' : cacheD ? 'DOCX' : 'DOCX (render)'}
                            </button>
                            {!isCurrent && (
                              <button
                                onClick={() => handleSetCurrent(rec.record_id, v.version_id)}
                                disabled={settingCurrent !== null}
                                aria-busy={settingCurrent === v.version_id}
                                className={`inline-flex min-h-11 items-center gap-1.5 px-3 rounded-control text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-50 transition-colors ${focusRing}`}
                              >
                                {settingCurrent === v.version_id && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                                {settingCurrent === v.version_id ? 'Saving...' : 'Set as current'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!loading && !error && nextCursor && (
        <div className="flex flex-col items-center gap-2">
          {moreError && <p role="alert" className="text-sm text-destructive">{moreError}</p>}
          <button type="button" onClick={() => void loadMore()} disabled={loadingMore}
            className={`inline-flex min-h-11 items-center gap-2 px-5 rounded-control border border-border bg-card text-sm hover:bg-muted disabled:opacity-50 transition-colors ${focusRing}`}>
            {loadingMore && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            {loadingMore ? 'Loading more...' : moreError ? 'Try loading more again' : 'Load more resumes'}
          </button>
        </div>
      )}

      {/* Version diff modal */}
      {diffRecord && (
        <Suspense fallback={null}>
          <VersionDiffViewer record={diffRecord} onClose={() => setDiffRecord(null)} />
        </Suspense>
      )}

      {/* Destructive-delete confirmation */}
      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => { if (!open) setPendingDelete(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this tailoring record?</AlertDialogTitle>
            <AlertDialogDescription>
              {`"${pendingDelete?.label ?? ''}" and all its versions will be permanently deleted. This cannot be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (!pendingDelete) return;
                handleDeleteRecord(pendingDelete.id);
                setPendingDelete(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
