/** Pipeline statuses that belong on Jobs → Applied rather than Saved. */
export const APPLIED_PIPELINE_STATUSES = new Set([
  'applied',
  'interview',
  'interviewing',
  'ghosted',
  'offer',
  'rejected',
  'withdrawn',
]);

type SavedStatus = { status?: string; next_step?: { tracker_status?: string | null } };

/** Job cards and tracker updates use different names for the interview stage. */
export function savedStatus(row: SavedStatus) {
  const stages = [row.status, row.next_step?.tracker_status].map(s => (s || '').toLowerCase());
  for (const status of ['rejected', 'withdrawn', 'ghosted', 'offer', 'interview', 'interviewing', 'applied'] as const) {
    if (stages.includes(status)) return status === 'interviewing' ? 'interview' : status;
  }
  return 'interested';
}

export function isAppliedSavedJob(row: SavedStatus): boolean {
  return savedStatus(row) !== 'interested';
}
