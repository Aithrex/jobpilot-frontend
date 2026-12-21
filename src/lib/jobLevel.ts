import { seniorityViewOf } from '@/lib/careerJobs';
import type { DescriptionLevel, LevelEstimate, WorkdayJob } from '@/types/jobs';

/**
 * What a card says about the role's level.
 *
 * Three answers, never blurred together:
 *  - `stated`: the title, the description or the years the posting asks for
 *    put it in a band (the server's `seniority`);
 *  - `estimated`: the posting states no level or years, and the server read a
 *    likely band from softer wording ("you will mentor junior engineers"). It
 *    is shown lighter and prefixed "Likely", and the level FILTER still treats
 *    the card as "no level stated", so a wrong estimate can never hide a job;
 *  - `unstated`: neither. The card says so plainly.
 */
export type JobLevelKind = 'stated' | 'estimated' | 'unstated';

export interface JobLevelLabel {
  kind: JobLevelKind;
  /** Short chip text: "Mid level", "Likely Senior", "Level not stated". */
  text: string;
  /** Hover / screen-reader explanation. */
  title: string;
}

const NAME: Record<LevelEstimate['level'], string> = {
  intern: 'Internship',
  entry: 'Entry level',
  mid: 'Mid level',
  senior: 'Senior',
  staff: 'Staff+',
};

const SHORT: Record<LevelEstimate['level'], string> = {
  intern: 'Intern',
  entry: 'Entry',
  mid: 'Mid',
  senior: 'Senior',
  staff: 'Staff+',
};

type LevelJob = Pick<WorkdayJob, 'posted_seniority' | 'experience_minimum' | 'seniority' | 'title' | 'level_estimate' | 'score_basis' | 'level_checked'>;

export function withDescriptionLevel<T extends LevelJob>(job: T, detail?: DescriptionLevel): T {
  if (!detail?.seniority || (job.seniority && job.seniority !== 'unknown' && job.score_basis !== 'title_only')) return job;
  if (detail.seniority === 'unknown' && job.seniority && job.seniority !== 'unknown') return job;
  return {
    ...job,
    level_checked: true,
    seniority: detail.seniority,
    level_estimate: detail.seniority === 'unknown' ? detail.level_estimate ?? job.level_estimate : null,
  };
}

export function jobLevelLabel(original: LevelJob, detail?: DescriptionLevel): JobLevelLabel {
  const job = withDescriptionLevel(original, detail);
  const view = seniorityViewOf(job as WorkdayJob);
  if (job.posted_seniority === 'senior' && typeof job.experience_minimum === 'number') {
    const minimum = job.experience_minimum;
    return {
      kind: 'stated',
      text: `Senior · ${minimum}+ ${minimum === 1 ? 'year' : 'years'}`,
      title: 'The posting has a senior title or grade. Its minimum experience fits your profile.',
    };
  }
  if (view !== 'unknown') {
    return { kind: 'stated', text: NAME[view], title: `${NAME[view]}, from the posting` };
  }
  const est = job.level_estimate;
  if (est && est.level in SHORT) {
    return {
      kind: 'estimated',
      text: `Likely ${SHORT[est.level]}`,
      title: est.basis
        ? `Estimated from the description. "${est.basis}"`
        : 'Estimated from the responsibilities in the description.',
    };
  }
  if (job.score_basis === 'title_only' && !job.level_checked) {
    return { kind: 'unstated', text: 'Level pending', title: 'Only the title has been checked. Open the description to check for experience requirements.' };
  }
  return {
    kind: 'unstated',
    text: 'Level not stated',
    title: 'We could not identify a level or experience requirement. Check the description for details.',
  };
}
