/**
 * One application, one line.
 *
 * The row deliberately carries four things — avatar, role, company, applied
 * date — plus at most one urgency marker. Everything else lives in the detail
 * pane. It also carries no status colour: the section header above it already
 * says the stage. Only rows inside a merged section label themselves.
 *
 * The main body is a real `<button>` so the row is reachable by keyboard, and
 * the apply prompt sits as a sibling beneath it rather than nested inside,
 * which would be invalid and unreachable.
 */
import { AlertTriangle, BellRing } from 'lucide-react';

import type { TailoringRecord } from '@/types/resume';
import { appliedDayOf, formatCivilDay } from '@/lib/applicationDates';
import { cn } from '@/lib/utils';

import { APPLY_PROMPT, statusMeta } from './trackerConfig';
import type { ApplicationPatch } from './useTrackerData';
import {
  companyOf,
  daysUntil,
  initials,
  isConfirmationPending,
  isUntailoredStub,
  relDate,
  titleOf,
} from './trackerUtils';

interface ApplicationRowProps {
  record: TailoringRecord;
  selected: boolean;
  saving: boolean;
  /** True inside a merged section, where the stage is ambiguous. */
  showStatusLabel: boolean;
  draggable: boolean;
  onSelect: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onPatch: (patch: ApplicationPatch, opts?: { quiet?: boolean }) => void;
}

export default function ApplicationRow({
  record,
  selected,
  saving,
  showStatusLabel,
  draggable,
  onSelect,
  onDragStart,
  onDragEnd,
  onPatch,
}: ApplicationRowProps) {
  const app = record.application || {};
  const title = titleOf(record);
  const company = companyOf(record);
  const meta = statusMeta(app.status);

  const appliedDay = appliedDayOf(app);
  const due = daysUntil(app.next_action_date);
  const overdue = due !== null && due < 0;
  const urgent = due !== null && due >= 0 && due <= 2;
  const pending = isConfirmationPending(app);

  // The third line only exists when there is something to put on it, so the
  // common row stays two lines tall.
  const ats = record.ats_scores?.overall;
  const baseResume = isUntailoredStub(record);
  const note = app.next_action_note?.trim();
  const hasSignals = typeof ats === 'number' || baseResume || Boolean(note);

  return (
    <li
      draggable={draggable}
      onDragStart={(e) => {
        if (!draggable) return;
        onDragStart();
        e.dataTransfer.effectAllowed = 'move';
        try {
          e.dataTransfer.setData('text/plain', record.record_id);
        } catch {
          /* Safari refuses setData outside a user gesture; the drag still works. */
        }
      }}
      onDragEnd={onDragEnd}
      className={cn(
        'border-b border-border/60 last:border-b-0 transition-colors duration-150',
        selected ? 'bg-nav-active' : 'hover:bg-muted/40',
        draggable && 'cursor-grab active:cursor-grabbing',
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
        className="grid w-full grid-cols-[2rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 sm:flex rounded-none px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span
          aria-hidden
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-caption font-semibold text-primary"
        >
          {initials(company || title)}
        </span>

        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-medium text-foreground">{title}</span>
          <span className="block truncate text-body-sm text-muted-foreground">
            {company || 'Company not specified'}
            {showStatusLabel && (
              <>
                {' · '}
                <span className={meta.tone}>{meta.label}</span>
              </>
            )}
          </span>

          {hasSignals && (
            <span className="mt-0.5 flex items-center gap-1.5 text-body-sm text-muted-foreground">
              {typeof ats === 'number' && (
                <span className="tabular-nums" title="How well the tailored resume scores for this job">
                  ATS {Math.round(ats)}
                </span>
              )}
              {baseResume && (
                <>
                  {typeof ats === 'number' && <span aria-hidden>·</span>}
                  <span>Base resume</span>
                </>
              )}
              {note && (
                <>
                  {(typeof ats === 'number' || baseResume) && <span aria-hidden>·</span>}
                  <span className="truncate">{note}</span>
                </>
              )}
            </span>
          )}
        </span>

        <span className="col-start-2 flex flex-wrap items-center gap-x-3 sm:block sm:shrink-0 sm:text-right">
          {appliedDay ? (
            <span title="The day you applied" className="block text-body-sm tabular-nums text-muted-foreground">
              {formatCivilDay(appliedDay)}
            </span>
          ) : (
            <span className="block text-body-sm text-muted-foreground">Not applied</span>
          )}
          {due !== null && (overdue || urgent) && app.status !== 'offer' && (
            // A verb, not just a date: what is due, and when.
            <span
              className={cn(
                'mt-0.5 flex items-center justify-end gap-1 text-body-sm font-medium',
                overdue ? 'text-destructive' : 'text-primary',
              )}
              title={app.next_action_note || 'Your next step for this application'}
            >
              {overdue ? <AlertTriangle className="h-3 w-3" aria-hidden /> : <BellRing className="h-3 w-3" aria-hidden />}
              {overdue ? `Follow up, ${relDate(app.next_action_date).toLowerCase()}` : `Follow up ${relDate(app.next_action_date).toLowerCase()}`}
            </span>
          )}
        </span>
      </button>

      {/* The unanswered question stays on the row. It is one tap, and moving it
          into the pane would mean it is only ever seen by someone who already
          went looking. */}
      {pending && (
        <div
          role="group"
          aria-label={`${APPLY_PROMPT.question} ${title}`}
          className="flex flex-wrap items-center gap-2 px-3 pb-2.5 pl-14"
        >
          <span className="text-body-sm font-medium text-foreground">{APPLY_PROMPT.question}</span>
          <button
            type="button"
            disabled={saving}
            onClick={() =>
              onPatch(
                {
                  status: 'applied',
                  applied_at: new Date().toISOString(),
                  confirmation_pending: false,
                },
                { quiet: true },
              )
            }
            className="hit-target rounded-md bg-primary px-2.5 py-1 text-body-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            {APPLY_PROMPT.confirm}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => onPatch({ status: 'saved', confirmation_pending: false }, { quiet: true })}
            className="hit-target rounded-md border border-border bg-card px-2.5 py-1 text-body-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            {APPLY_PROMPT.save}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => onPatch({ confirmation_pending: false }, { quiet: true })}
            className="hit-target rounded-md px-2 py-1 text-body-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            {APPLY_PROMPT.dismiss}
          </button>
        </div>
      )}
    </li>
  );
}
