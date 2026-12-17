import { createContext, useContext, useEffect, useState } from 'react';
import { apiService } from '@/lib/api';
import { cacheJdText, readCachedDescription } from '@/lib/craftHandoff';
import { decodeJobHtml } from '@/lib/format';
import type { DescriptionLevel, Job } from '@/types/jobs';

export const DescriptionLevelContext = createContext<
  ((id: string, url: string, level: DescriptionLevel) => void) | null
>(null);

export interface JobDescriptionState extends DescriptionLevel {
  text: string;
  loading: boolean;
  error: string;
}

/**
 * The full job description for a card, loaded only when `enabled`.
 *
 * Board rows ship without a body (it is stored server side), so the text comes
 * from the inline `description` when present, then the session cache, then
 * `apiService.fetchJobDescription` on the posting URL. One implementation for
 * the card's Details and the quick-look panel, so they never disagree.
 */
export function useJobDescription(
  job: Pick<Job, 'job_id' | 'description' | 'apply_link' | 'title' | 'company'> | null,
  enabled: boolean,
): JobDescriptionState {
  const remember = useContext(DescriptionLevelContext);
  const [result, setResult] = useState<{ key: string; state: JobDescriptionState }>();
  const jobId = job?.job_id;
  const inline = job?.description;
  const url = job?.apply_link || '';
  const title = job?.title;
  const company = job?.company;
  const key = JSON.stringify([jobId, url]);
  const state = result?.key === key ? result.state : undefined;

  // Apply newly discovered levels to the list on close or navigation. Doing it
  // mid-read could remove the current card and close its description.
  useEffect(() => {
    if (!remember || !enabled || !jobId || !state?.seniority) return;
    const { seniority, level_estimate } = state;
    return () => remember(jobId, url, { seniority, level_estimate });
  }, [remember, enabled, jobId, url, state]);

  useEffect(() => {
    if (!enabled || !jobId) return;
    const setState = (next: JobDescriptionState) => setResult({ key, state: next });
    const stored = (inline || '').trim();
    if (stored) {
      setState({ text: decodeJobHtml(stored), loading: false, error: '' });
      return;
    }
    if (!url) {
      setState({ text: '', loading: false, error: 'No description is stored for this listing.' });
      return;
    }
    const cached = readCachedDescription(url);
    if (cached) {
      setState({ ...cached.level, text: decodeJobHtml(cached.text), loading: false, error: '' });
      return;
    }
    let cancelled = false;
    setState({ text: '', loading: true, error: '' });
    const failed = 'We could not load this job description. Open the posting to read it.';
    apiService.fetchJobDescription(url, title, company).then((resp) => {
      if (cancelled) return;
      if (resp.data?.ok && resp.data.jd_text) {
        const jd = resp.data.jd_text.trim();
        const { seniority, level_estimate } = resp.data;
        const level = { seniority, level_estimate };
        cacheJdText(url, jd, level);
        setState({ ...level, text: decodeJobHtml(jd), loading: false, error: '' });
        return;
      }
      setState({ text: '', loading: false, error: failed });
    }).catch(() => {
      if (!cancelled) setState({ text: '', loading: false, error: failed });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, jobId, inline, url, key, title, company]);

  return state ?? { text: '', loading: enabled, error: '' };
}
