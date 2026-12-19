import { useMemo } from 'react';

import type { ApplicationStatus, TailoringRecord } from '@/types/resume';
import { cn } from '@/lib/utils';

import { statusKeyOf, statusMeta } from './trackerConfig';
import { needsFollowUp, reachedInterview } from './trackerInsights';
import { daysUntil } from './trackerUtils';

const stages = ['applied', 'interviewing', 'offer', 'rejected'] as const;

interface Props {
  records: TailoringRecord[];
  selected: Set<ApplicationStatus>;
  onSelect: (key: ApplicationStatus) => void;
}

/** Current stages reflect the active search and date range. */
export default function CurrentStages({ records, selected, onSelect }: Props) {
  const counts = useMemo(() => {
    const totals = { applied: 0, interviewing: 0, offer: 0, rejected: 0 };
    let followUps = 0;
    let due = 0;
    let afterInterview = 0;
    for (const record of records) {
      const key = statusKeyOf(record.application?.status);
      if (key === 'applied') {
        totals.applied++;
        if (needsFollowUp(record)) followUps++;
      } else if (key === 'interviewing') {
        totals.interviewing++;
        const days = daysUntil(record.application?.next_action_date);
        if (days != null && days <= 7) due++;
      } else if (key === 'offer') {
        totals.offer++;
      } else if (key === 'rejected') {
        totals.rejected++;
        if (reachedInterview(record)) afterInterview++;
      }
    }
    const details = {
      applied: followUps ? `${followUps} ready for follow-up` : totals.applied ? 'Awaiting updates' : 'No pending replies',
      interviewing: due ? `${due} due within a week` : totals.interviewing ? 'In conversation' : 'No active interviews',
      offer: totals.offer ? 'Review offer details' : 'No current offers',
      rejected: afterInterview ? `${afterInterview} after interview` : totals.rejected ? 'Closed by employer' : 'No rejections',
    };
    return { totals, details };
  }, [records]);

  return (
    <div role="group" aria-label="Current stage" className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
      {stages.map(key => {
        const { Icon, label, tone } = statusMeta(key);
        const active = selected.has(key);
        return (
          <button
            type="button"
            key={key}
            aria-pressed={active}
            aria-label={`${label} ${counts.totals[key]}`}
            onClick={() => onSelect(key)}
            className={cn(
              'group min-w-0 rounded-xl border px-2.5 py-3 text-left transition-colors sm:px-4',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active ? 'border-primary bg-primary/5 ring-1 ring-primary'
                : 'border-border bg-card shadow-soft hover:border-primary/50 hover:bg-muted/40',
            )}
          >
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span className={cn(
                'relative hidden shrink-0 place-items-center min-[375px]:grid lg:mr-1 lg:size-8',
                tone,
              )} aria-hidden>
                <span className="absolute inset-0 hidden rounded-lg bg-current opacity-10 lg:block" />
                <Icon className="size-4" />
              </span>
              <span className="text-xs min-[375px]:text-body-sm font-medium">{label}</span>
              <span className="ml-auto font-display text-xl font-semibold leading-none tabular-nums lg:text-2xl">
                {counts.totals[key]}
              </span>
            </span>
            <span className="mt-1.5 hidden text-caption lg:pl-0.5 text-muted-foreground lg:block">
              {counts.details[key]}
            </span>
          </button>
        );
      })}
    </div>
  );
}
