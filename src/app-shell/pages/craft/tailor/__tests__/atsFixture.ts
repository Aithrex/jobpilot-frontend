import type { ATSScores } from '@/types/resume';

/** Include legacy fields so each test can focus on the relevant scoring rubric. */
export function atsFixture(scores: Partial<ATSScores>): ATSScores {
  return {
    overall: null, keyword_match: 0, keyword_frequency: 0, skills_alignment: 0,
    experience_relevance: null, quantifiable_impact: 0, bullet_quality: 0,
    format_score: null, section_completeness: 0, suggestions: [], missing_keywords: [],
    strengths: [], ...scores,
  };
}
