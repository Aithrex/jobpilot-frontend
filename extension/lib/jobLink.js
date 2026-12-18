// Shared by the tracker and extension. Only the server decides posting identity.
const idName = /^(?:gh_jid|ashby_jid|jobid|job_id|jid|id|reqid|req_id|req|requisition_?id|posting_?id|jk|vjk|pid|opportunityid|r_id|jobreqid|job|jobreq|currentjobid|jobpostingid|job_?code|position_?id|vacancyid|job_?number)$/i;
const privateKey = /token|email|password|secret|session|signature|candidate|applicant|application|auth|accesskey|^code$|^key$|^sig$|^jwt$|^ticket$/i;
const privatePage = /(?:^|\/)(?:apply|applications?|candidates?|candidate-home|candidatehome|myjobs|login|signin|sign-in|account|profile|dashboard|confirmation|confirmed|thank-?you|submitted|status|success|auth|invite|interview|onboarding|resume|tokens?)(?:[./;_-]|$)/i;

const jobPath = /(?:^|\/)(?:jobs?|careers?|positions?|openings?|vacanc(?:y|ies)|requisitions?|opportunit(?:y|ies)|postings?|roles?|job-details?|jobdetail|viewjob)(?:\/|$)/i;
const jobHost = /(?:^|[.-])(?:jobs?|careers?|recruiting|workable|myworkdayjobs|greenhouse|ashbyhq|lever|smartrecruiters|icims|jobvite|bamboohr)(?:[.-]|$)/i;

export function publicJobLink(raw) {
  if (!raw || raw.length > 2000 || /[\u0000-\u001f\\]/.test(raw) || /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(raw)) return '';
  try {
    const url = new URL(raw.trim());
    const path = decodeURIComponent(url.pathname);
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !url.hostname.includes('.') || !/[a-z]$/i.test(url.hostname) ||
        /(^|\.)aspirely\.me$|\.(?:local|internal|localhost|test|invalid|lan|corp|home)$/i.test(url.hostname) ||
        /[%@\\?#;]|\/\//.test(path) || /%2f/i.test(url.pathname) || privatePage.test(path) ||
        /(?:^|[/#?&])(?:jobs?|requisitions?|req|jobid|job_id)[/=]/i.test(url.hash)) return '';
    const kept = new URLSearchParams();
    for (const [name, value] of url.searchParams) {
      if (privateKey.test(name)) return '';
      if (!idName.test(name)) continue;
      if (kept.toString() || !/^[a-z\d_.-]{1,80}$/i.test(value)) return '';
      kept.set(name.toLowerCase(), value);
    }
    const jobParam = [...kept.keys()].some(key => !['id', 'pid', 'r_id', 'req'].includes(key));
    if (!jobPath.test(path) && !jobHost.test(url.hostname) && !jobParam) return '';
    url.search = kept.toString();
    url.hash = '';
    url.pathname = url.pathname.replace(/\/+$/, '');
    return url.href;
  } catch {
    return '';
  }
}

export const shareMessages = {
  added: 'Added to Aspirely. Other job seekers can now find this opening.',
  already_listed: 'Already listed on Aspirely. We kept the existing posting.',
  checking: 'Someone is already checking this link. Try again in a minute.',
  pending: 'Saved for verification. This link is still private until we confirm the opening.',
  unsupported: 'Open one public job posting and share its direct link.',
  unavailable: 'This opening could not be added. Check that it is still open.',
};
