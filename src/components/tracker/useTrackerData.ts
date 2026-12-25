/**
 * All tracker network state in one place: the records themselves, the
 * auxiliary intelligence panels, and the two mutations (change stage, patch
 * fields). Lifted out of the old ApplicationsTab so the view components stay
 * presentational.
 */
import { notifyError } from '@/lib/notify';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { apiService } from '@/lib/api';
import type { ApplicationStatus, TailoringRecord } from '@/types/resume';

export interface Reframe {
  acknowledgement: string;
  what_went_right: string;
  next_actions: string[];
  silver_lining: string;
}

export type ApplicationPatch = Parameters<typeof apiService.updateApplication>[1];

export function useTrackerData() {
  const [records, setRecords] = useState<TailoringRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const [reframe, setReframe] = useState<Reframe | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  /** Records already fetched in full. Reset whenever the slim list reloads. */
  const hydratedRef = useRef<Set<string>>(new Set());
  const latestRead = useRef(0);
  const changedDuringRead = useRef(new Set<string>());

  /**
   * Silent mode re-fetches in place without toggling the page skeleton, so a
   * post-action refresh (applying a Gmail suggestion, say) doesn't blank the
   * screen for a second. Only the first load shows the skeleton.
   */
  const load = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    const request = ++latestRead.current;
    changedDuringRead.current.clear();
    if (!silent) {
      setLoading(true);
      setLoadError(null);
    }

    // The tracker uses the complete set of slim rows for counts and filters.
    // A later Gmail refresh or stage edit can finish before the last page.
    try {
      const resp = await apiService.listTailoringRecords({ view: 'list' });
      if (request !== latestRead.current) return;
      if (resp.error || !Array.isArray(resp.data?.records)) {
        // Track the failure so the page can offer a retry instead of
        // masquerading as an empty pipeline.
        setLoadError(resp.error || 'Could not load applications');
        if (silent) toast.error("Couldn't refresh applications");
      } else {
        const rows = resp.data.records;
        const changed = new Set(changedDuringRead.current);
        setRecords(prev => {
          if (!changed.size) return rows;
          const local = new Map(prev.map(row => [row.record_id, row]));
          return rows.map(row => changed.has(row.record_id) ? local.get(row.record_id) ?? row : row);
        });
        setLoadError(null);
        // These rows are slim again, so anything previously fetched in full has
        // just been replaced by a stub.
        hydratedRef.current.clear();
      }
    } catch {
      if (request === latestRead.current) setLoadError('Could not load applications');
    } finally {
      if (request === latestRead.current) setLoading(false);
    }
  }, []);

  const refetch = useCallback(() => load(), [load]);
  const refetchSilent = useCallback(() => load({ silent: true }), [load]);
  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const onSaved = () => { void refetchSilent(); };
    window.addEventListener('resume:application-saved', onSaved);
    return () => window.removeEventListener('resume:application-saved', onSaved);
  }, [refetchSilent]);

  const updateRecord = useCallback(
    (id: string, patcher: (r: TailoringRecord) => TailoringRecord, edited = true) => {
      if (edited) changedDuringRead.current.add(id);
      setRecords((prev) => prev.map((r) => (r.record_id === id ? patcher(r) : r)));
    },
    [],
  );

  /**
   * List rows arrive without `jd_text`, `versions` or the full `ats_scores`,
   * all of which the detail pane and the re-tailor handoff need. The first time
   * a record is opened we fetch it whole and merge it in; a record already
   * fetched is never fetched again, so flicking between two applications costs
   * one request each and nothing after that.
   */
  const hydrate = useCallback(
    async (id: string) => {
      if (hydratedRef.current.has(id)) return;
      hydratedRef.current.add(id);

      const resp = await apiService.getTailoringRecord(id);
      if (resp.error || !resp.data?.record) {
        // Let a later open try again rather than leaving the pane permanently
        // short of a job description.
        hydratedRef.current.delete(id);
        return;
      }

      const full = resp.data.record;
      updateRecord(id, (local) => ({
        ...local,
        ...full,
        // Local wins on `application`: an optimistic stage change made a moment
        // ago is newer than whatever this response was built from.
        application: { ...(full.application || {}), ...(local.application || {}) },
      }), false);
    },
    [updateRecord],
  );

  /** Optimistic stage change with rollback. Used by drag, the pane and the row. */
  const setStatus = useCallback(
    async (id: string, status: ApplicationStatus) => {
      const current = records.find((r) => r.record_id === id);
      if (!current) return;
      const previous = (current.application?.status || 'draft') as ApplicationStatus;
      if (previous === status) return;

      updateRecord(id, (r) => ({ ...r, application: { ...(r.application || {}), status } }));
      setSavingId(id);
      const resp = await apiService.updateApplication(id, { status });
      setSavingId(null);

      if (resp.error) {
        updateRecord(id, (r) => ({
          ...r,
          application: { ...(r.application || {}), status: previous },
        }));
        toast.error("Couldn't move that application. Reverted.");
        return;
      }

      updateRecord(id, (r) => ({
        ...r,
        application: { ...(r.application || {}), ...resp.data!.application },
      }));

      if (status === 'rejected') {
        const refr = await apiService.reframeRejection(id);
        if (refr.data?.reframe) setReframe(refr.data.reframe);
      }
    },
    [records, updateRecord],
  );

  /** Field-level save. `quiet` suppresses the toast for one-tap prompt answers. */
  const patch = useCallback(
    async (id: string, body: ApplicationPatch, { quiet = false }: { quiet?: boolean } = {}) => {
      setSavingId(id);
      const resp = await apiService.updateApplication(id, body);
      setSavingId(null);
      if (resp.error) {
        toast.error("Couldn't save those changes");
        return;
      }
      updateRecord(id, (r) => ({
        ...r,
        application: { ...(r.application || {}), ...resp.data!.application },
      }));
      if (!quiet) toast.success('Saved');
    },
    [updateRecord],
  );

  /** Wave off the follow-up nudge. It comes back if the application changes. */
  const dismissFollowUp = useCallback(
    async (recordId: string) => {
      const r = await apiService.dismissIntelligenceFollowup(recordId);
      if (r.error) {
        notifyError("Couldn't hide that reminder", r.error);
        return false;
      }
      const now = new Date().toISOString();
      updateRecord(recordId, (rec) => ({
        ...rec,
        application: { ...(rec.application || {}), followup_dismissed_at: now },
      }));
      return true;
    },
    [updateRecord],
  );

  /**
   * Move several applications to one stage. A few at a time, so a tracker of
   * hundreds does not open hundreds of connections; each row updates as its
   * own save lands, and the ones that failed are reported, not hidden.
   */
  const setStatusForMany = useCallback(
    async (ids: string[], status: ApplicationStatus) => {
      if (!ids.length) return { moved: 0, failed: 0 };
      setBulkBusy(true);
      let moved = 0;
      let failed = 0;
      const queue = [...ids];
      const worker = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
          const resp = await apiService.updateApplication(id, { status });
          if (resp.error || !resp.data) {
            failed += 1;
            continue;
          }
          moved += 1;
          const saved = resp.data.application;
          updateRecord(id, (r) => ({ ...r, application: { ...(r.application || {}), ...saved } }));
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
      setBulkBusy(false);
      return { moved, failed };
    },
    [updateRecord],
  );

  return {
    records,
    loading,
    loadError,
    savingId,
    bulkBusy,
    reframe,
    setReframe,
    refetch,
    refetchSilent,
    hydrate,
    setStatus,
    patch,
    dismissFollowUp,
    setStatusForMany,
  };
}
