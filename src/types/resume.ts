export interface ResumeContact {
  name: string;
  email: string;
  phone: string;
  linkedin: string;
  github: string;
  location?: string;
  portfolio?: string;
}

export interface ResumeExperience {
  content_id?: string;
  title: string;
  company: string;
  location: string;
  dates: string;
  type: string;
  bullets: string[];
}

export interface ResumeEducation {
  content_id?: string;
  degree: string;
  institution: string;
  location: string;
  dates: string;
  gpa: string;
  coursework: string;
}

export interface ResumeProject {
  content_id?: string;
  name: string;
  dates: string;
  bullets: string[];
  tech: string;
  /** Repo or demo link. Set by the backend only from links the uploaded resume shows, or typed by the user. */
  url?: string;
}

export interface ResumeAdditionalEntry {
  content_id?: string;
  title?: string;
  organization?: string;
  location?: string;
  dates?: string;
  url?: string;
  bullets?: string[];
  body?: string;
}

export interface ResumeAdditionalSection {
  content_id?: string;
  heading: string;
  original_heading?: string;
  semantic_type?: string;
  layout_supported?: string;
  parse_status?: string;
  raw_text?: string;
  reason?: string;
  entries?: ResumeAdditionalEntry[];
}

export interface ATSKeywordAudit {
  matched: string[];
  missing: string[];
  partial: string[];
  coverage_percentage: number;
  required_missing: string[];
  required_coverage: number;
}

export interface TailoredFullResume {
  document_assessment?: DocumentAssessment;
  tailoring_run?: {
    policy_version: string;
    content_hash: string;
    source_hash: string;
    jd_hash: string;
    provenance: { fact_id: string; entity: string; text: string; state: string }[];
  };
  tailoring_preferences?: {
    locked_fact_ids?: string[];
    locked_text?: Record<string, string>;
    omitted_fact_ids?: string[];
    summary_locked?: boolean;
    omit_summary?: boolean;
    /** Format choices (src/lib/resumeFormat.ts). Absent = the original layout. */
    page_length?: 'one' | 'two';
    density?: 'compact' | 'comfortable';
    accent?: 'black' | 'navy';
    section_order?: 'auto' | 'education_first' | 'experience_first';
  };
  /** Employer-side read of this resume (backend services/screener_sim.py). */
  screener?: ScreenerReport;
  contact: ResumeContact;
  summary: string;
  skills: Record<string, string[]>;
  experience: ResumeExperience[];
  education: ResumeEducation[];
  certifications: string[];
  projects: ResumeProject[];
  additional_sections?: ResumeAdditionalSection[];
  content_manifest?: Record<string, unknown>;
  content_selection?: {
    selection_version?: string;
    page_outcome?: string;
    disclosure?: string;
    omitted_bullets?: Array<Record<string, unknown>>;
    attempts?: number;
    preservation?: { ok?: boolean; status?: string; errors?: string[]; warnings?: string[] };
  };
  /** Tailor-chosen skills heading; must be one of the renderer whitelist. */
  skills_section_title?: string;
  target_role?: string;
  ats_keyword_audit?: ATSKeywordAudit;
  /** Claim-verification sidecar (backend attaches post-tailor; absent on
   * older records = "not verified yet"). See ResumeVerification. */
  verification?: ResumeVerification;
  /**
   * Where each known skill belongs, decided by the backend at tailor time.
   * `map` is canonical-skill-key -> heading and covers both the base resume's
   * own placements and the JD terms it lacked; `order` is the base resume's
   * heading order, needed to re-insert a heading that `_polish_skills` pruned
   * out of this document. Absent on records tailored before this shipped.
   */
  _skill_headings?: { map: Record<string, string>; order: string[] };
  /** FLASH-tiered missing required terms. Honest replacement for click-to-add. */
  match_gaps?: MatchGaps;
  /** Deferred-summary writer sidecar. Absent on records tailored before it shipped. */
  summary_write?: SummaryWriteDiagnostic;
}

export interface SummaryWriteDiagnostic {
  writer_revision: string;
  role_label: string;
  jd_family_key?: string;
  candidate_family_key?: string;
  support?: number;
  source: "generated" | "base";
  attempts: number;
  reasons: string[];
  refreshed_after_augment?: boolean;
}

export interface JDAnalysis {
  job_title: string;
  company: string;
  location: string;
  employment_type: string;
  required_skills: string[];
  preferred_skills: string[];
  responsibilities: string[];
  qualifications: string[];
  experience_years: string;
  industry: string;
  keywords: string[];
  /** Non-skill JD terms (domain / logistics / seniority / title). Not scored. */
  jd_context?: {
    domain?: string[];
    logistics?: string[];
    seniority?: string[];
    title?: string[];
  };
}

export interface MatchGapItem {
  item: string;
  why: string;
  span?: string;
  section?: string;
  match_method?: string;
}

export interface MatchGaps {
  required_coverage?: number | null;
  coverage_percentage?: number | null;
  already_demonstrated?: MatchGapItem[];
  defensible: MatchGapItem[];
  learnable: MatchGapItem[];
  stretch: MatchGapItem[];
  incomplete?: boolean;
}

/** @deprecated v1 LLM-simulated per-vendor scores - v2 backends emit
 * `vendor_compat` checklists instead. Present only on stored v1 records. */
export interface ATSScannerScores {
  workday: number;
  greenhouse: number;
  lever: number;
  icims: number;
  taleo: number;
  smartrecruiters: number;
}

/** @deprecated v1 pseudo-signal - removed in v2. */
export interface AIScreenerScores {
  overall: number;
  relevance: number;
  seniority_fit: number;
  culture_fit: number;
}

export type AtsVendor =
  | "workday"
  | "greenhouse"
  | "lever"
  | "icims"
  | "taleo"
  | "smartrecruiters";

export type CheckStatus = "pass" | "warn" | "fail";

export interface VendorCheckItem {
  id: string;
  label: string;
  status: CheckStatus;
}

export interface VendorCompatEntry {
  status: CheckStatus;
  checks: VendorCheckItem[];
}

/** Real pypdf round-trip checks (first-class in v2 - no more untyped casts). */
export interface PdfParseabilityChecks {
  extraction_ok?: boolean;
  single_page?: boolean;
  page_count?: number;
  contact_name_found?: boolean;
  contact_email_found?: boolean;
  contact_phone_found?: boolean;
  contact_at_top?: boolean;
  sections_found?: string[];
  sections_missing?: string[];
  sections_in_order?: boolean;
  skills_keywords_found?: number;
  skills_keywords_total?: number;
  experience_dates_parseable?: number;
  experience_dates_total?: number;
  no_glyph_corruption?: boolean;
  word_join_issues?: string[];
}

export interface MissingKeywordsClassified {
  skills: string[];
  logistics: string[];
  compliance: string[];
}

/**
 * ATS scores - a union of the stored v1 shape and the honest v2 rubric.
 * v2 (schema_version === 2): 100% deterministic overall (hard_skill_match
 * 30% / title_alignment 15% / quantified_impact 15% / REAL ats_parseability
 * 15% / section_completeness 10% / recency_relevance 8% / readability 7%),
 * per-vendor parse-compat CHECKLISTS instead of fake scanner scores, and
 * legacy alias keys (keyword_match = hard_skill_match, format_score =
 * ats_parseability, ...) so v1 readers keep working. Old records stored in
 * `tailoring_records` keep the v1 shape forever - branch with `isAtsV2()`
 * from `@/lib/atsScores`.
 */
/** Evidence-led v3 sidecar (schema_version 3 / evidence-v1). */
export interface DocumentAssessment {
  version: string;
  content_hash: string;
  jd_hash: string;
  ready: boolean;
  source_status: string;
  analysis_completeness: string;
  requirements: { id: string; text: string; priority: string; state: string; visible: boolean; locations: string[]; support_basis?: string }[];
  artifact: { format: string; status: string; issues: string[]; bytes_hash?: string; content_hash: string };
  reader_review: { status: string; apparent_role?: string; apparent_level?: string; reason?: string; findings: { kind: string; quote: string; explanation: string }[] };
  questions: { id: string; requirement: string; question: string }[];
}

/** assessment-v2 display buckets (schema_version 4). Mutually exclusive. */
export type AssessmentDisplayBucket =
  | 'supported_and_satisfied'
  | 'partial_or_related'
  | 'not_demonstrated'
  | 'conflict'
  | 'unknown';

export type AssessmentDocumentState =
  | 'satisfied'
  | 'partially_supported'
  | 'not_demonstrated'
  | 'contradicted'
  | 'unknown';

export type AssessmentSourceState =
  | 'supported'
  | 'listed_only'
  | 'related'
  | 'not_evidenced'
  | 'contradicted'
  | 'unknown';

export type AssessmentClaimState =
  | 'supported_explicit'
  | 'supported_semantic'
  | 'unverified'
  | 'contradicted';

export interface AssessmentRequirementEvaluation {
  requirement_id: string;
  document_state: AssessmentDocumentState;
  source_state: AssessmentSourceState;
  claim_state: AssessmentClaimState;
  match_method: 'exact' | 'recognized_alias' | 'semantic' | 'none';
  unmet_qualifiers?: string[];
  reason?: string;
  document_refs?: { span: string; section?: string; entity?: string }[];
  source_refs?: { fact_id: string; entity?: string; text?: string }[];
}

export interface AssessmentRequirementCounts {
  required: Partial<Record<AssessmentDisplayBucket, number>>;
  preferred: Partial<Record<AssessmentDisplayBucket, number>>;
  unspecified: Partial<Record<AssessmentDisplayBucket, number>>;
}

export interface AssessmentStageStatus {
  processing: 'pending' | 'running' | 'complete' | 'partial' | 'failed' | 'superseded';
  artifact: 'passed' | 'issues' | 'failed' | 'unchecked';
  source_check: 'complete' | 'partial' | 'unresolved';
  reader: 'completed' | 'unavailable' | 'partial';
  comparison: 'comparable' | 'not_comparable' | 'unavailable';
}

/**
 * assessment-v2 result (schema_version 4). No invented numeric overall —
 * use requirement counts, stages, and findings instead.
 */
export interface AssessmentCoverageSummary {
  priority?: string;
  percentage?: number | null;
  satisfied?: number;
  partial?: number;
  not_demonstrated?: number;
  uncertain?: number;
  total?: number;
  numerator?: number;
  denominator?: number;
  provisional?: boolean;
  incomplete_extraction?: boolean;
  status?: string;
  label?: string;
}

export interface AssessmentLedgerRow {
  requirement_id: string;
  display_text?: string;
  priority?: string;
  document_state?: AssessmentDocumentState | string;
  source_state?: AssessmentSourceState | string;
  claim_state?: AssessmentClaimState | string;
  match_method?: string;
  unmet_qualifiers?: string[];
  document_refs?: { span: string; section?: string; entity?: string }[];
  source_refs?: { fact_id?: string; entity?: string; text?: string }[];
  reason?: string;
}

export interface AssessmentV2Result {
  assessment_id: string;
  schema_version: 4;
  assessment_version: 'assessment-v2';
  stages: AssessmentStageStatus;
  evaluations?: AssessmentRequirementEvaluation[];
  counts?: AssessmentRequirementCounts;
  findings?: {
    kind: string;
    severity: string;
    explanation: string;
    requirement_id?: string;
    references?: { kind: string; value: string; secondary?: string }[];
  }[];
  top_actions?: string[];
  /** Always null for new assessment-v2 results. Never coerce to 0. */
  overall: null;
  required_coverage?: AssessmentCoverageSummary | null;
  preferred_coverage?: AssessmentCoverageSummary | null;
  ledger?: { requirements?: AssessmentLedgerRow[] } | null;
}

/** One part of the ATS score (backend `services/ats_score.py`). */
export interface AtsComponent {
  key: string;
  label: string;
  points: number;
  max: number;
  note?: string;
}

/**
 * The ATS score: one strict number for this resume against this job, with
 * what moved it. `score` is null when the job's requirements could not be
 * read (`band: "unavailable"`), never a made-up number.
 */
export interface AtsResult {
  version: string;
  score: number | null;
  band: 'excellent' | 'strong' | 'good' | 'fair' | 'weak' | 'needs_work' | 'unavailable';
  label: string;
  reason?: string;
  components: AtsComponent[];
  deductions: { key: string; points: number; reason: string }[];
  caps: { key: string; limit: number; reason: string }[];
  held_back_by?: string | null;
  skills: {
    proven: string[];
    in_projects: string[];
    listed_only: string[];
    missing: string[];
    nice_to_have_missing: string[];
  };
  years?: { required: number | null; relevant: number; total: number };
  degree?: { required: string | null; or_equivalent: boolean; met: boolean };
  fixes: string[];
}

export interface ATSScores {
  /** The ATS score with its breakdown (ats-1.0 and later). `overall` equals `ats.score`. */
  ats?: AtsResult;
  /** The resume it was tailored from, scored by the same rules. */
  ats_before?: { version: string; score: number | null; band: string; label: string } | null;
  assessment_version?: string;
  document_assessment?: DocumentAssessment;
  /** 2 = legacy honest rubric; 3 = evidence-v1 sidecar; 4 = assessment-v2. */
  schema_version?: number;
  /**
   * Numeric overall for legacy hybrid/v2 rubrics only.
   * assessment-v2 and evidence-led results use null — do not coerce to 0
   * for sort, meters, or nudge copy (use atsOverall() / isAssessmentV2()).
   */
  overall: number | null;
  /** Present when schema_version === 4 (may also ride as a top-level sibling). */
  assessment_id?: string;
  stages?: AssessmentStageStatus;
  evaluations?: AssessmentRequirementEvaluation[];
  counts?: AssessmentRequirementCounts;
  findings?: AssessmentV2Result['findings'];
  top_actions?: string[];
  canonical_requirements?: { id: string; display_text?: string; text?: string }[];
  // ── v2 rubric dimensions (absent on v1 records) ──
  hard_skill_match?: number;
  title_alignment?: number;
  quantified_impact?: number;
  ats_parseability?: number;
  recency_relevance?: number;
  readability?: number;
  vendor_compat?: Partial<Record<AtsVendor, VendorCompatEntry>>;
  found_keywords?: string[];
  render_error?: string;
  // ── shared / legacy-alias keys (always present) ──
  keyword_match: number;
  keyword_frequency: number;
  skills_alignment: number;
  experience_relevance: number | null;
  quantifiable_impact: number;
  bullet_quality: number;
  format_score: number | null;
  section_completeness: number;
  coverage_kind?: string;
  coverage_numerator?: number | null;
  coverage_denominator?: number | null;
  coverage_status?: string;
  coverage_provisional?: boolean;
  overall_unavailable?: boolean;
  required_coverage?: AssessmentCoverageSummary | null;
  preferred_coverage?: AssessmentCoverageSummary | null;
  term_presence?: {
    label?: string;
    percentage?: number;
    found?: string[];
    missing?: string[];
    denominator?: number;
    note?: string;
  } | null;
  ledger?: { requirements?: AssessmentLedgerRow[] } | null;
  layout_warnings?: string[];
  vendor_scores_measured?: boolean;
  requirement_diagnostics?: Array<{
    jd_text: string;
    classification: string;
    canonical_identity: string;
    accepted_aliases?: string[];
    matched_span?: string;
    matched_section?: string;
    source_support?: string;
    match_method?: string;
    unmet_qualifiers?: string[];
    in_denominator?: boolean;
    document_state?: string;
    reason?: string;
  }>;
  suggestions: string[];
  missing_keywords: string[];
  strengths: string[];
  // ── v1-only (optional; v2 backends stop emitting) ──
  scanners?: ATSScannerScores;
  ai_screener?: AIScreenerScores;
  // ── loose extras attached post-validation ──
  missing_keywords_classified?: MissingKeywordsClassified;
  ai_review_available?: boolean;
  pdf_parseable_score?: number;
  pdf_parseable_checks?: PdfParseabilityChecks;
  pdf_parseable_warnings?: string[];
  unevidenced_keywords?: string[];
  stuffing_warnings?: string[];
  hard_skill_unscored?: boolean;
  jd_context?: JDAnalysis['jd_context'];
}

// ─── Claim verification sidecar (rides inside tailored_resume) ────────────
export type BulletVerdict = "SUPPORTED" | "PARTIAL" | "UNSUPPORTED" | "UNVERIFIED";
export type FactSource = "resume" | "linkedin" | "github" | "user";

export interface VerificationItem {
  /** Verbatim text at verification time - re-anchor key after edits. */
  text: string;
  verdict: BulletVerdict;
  evidence_fact_ids: string[];
  /** Human-readable fact lines backing this bullet (resolved sheet refs). */
  evidence_display?: string[];
  flags: string[]; // e.g. "ungrounded_metric", "unsupported_product"
  unsupported_claim: string;
}

export interface ResumeVerification {
  status: "ok" | "degraded" | "skipped";
  model?: string;
  reason?: string;
  counts: { supported: number; partial: number; unsupported: number; unverified: number };
  /** Keyed by structural address: experience.{i}.bullets.{j} | summary.s{k} | projects.{i}.bullets.{j} */
  items: Record<string, VerificationItem>;
}

export interface TailorPipelineResult {
  jd_analysis: JDAnalysis;
  tailored_resume: TailoredFullResume;
  ats_scores?: ATSScores;
  base_selection?: BaseResumeSelection;
}

export interface ResumeStatus {
  has_resume: boolean;
  has_base_file?: boolean;
  skills?: string[];
  experience_years?: number;
  job_titles?: string[];
  summary?: string;
  parsed_at?: string;
  /** Resume Platform v3: id of the active resume asset (present when one exists). */
  resume_id?: string;
  filename?: string;
  /** Legacy object key of the active asset; kept for older download paths. */
  s3_key?: string;
}

// ─── Base resume assets (Resume Platform v3) ──────────────────────────────
// Row shape of GET /api/resume/versions - backed by `resume_assets`.
// Identity is `resume_id` everywhere (set-active, delete, original download);
// rows no longer carry an s3_key.
export type ParseStatus = "pending" | "parsed" | "failed";

export interface ResumeAssetRow {
  resume_id: string;
  filename: string;
  uploaded_at: string;
  size_bytes: number;
  parse_status: ParseStatus | string;
  is_active: boolean;
}

export type BaseSelectionMode = "auto" | "pinned" | "active" | "single";

export interface BaseResumeCandidate {
  resume_id: string;
  filename: string;
  match_score: number;
  is_selected: boolean;
  is_active?: boolean;
}

/** Sidecar on a completed tailor job: which uploaded file was the base. */
export interface BaseResumeSelection {
  resume_id: string;
  filename: string;
  mode: BaseSelectionMode;
  match_score?: number | null;
  reason: string;
  candidates?: BaseResumeCandidate[];
}

// ─── Async job status ─────────────────────────────────────────────────────
// The lifecycle of a `resume_jobs` document, polled via GET /api/resume/job/<id>.
// Backend writes: "queued"/"processing" while running, then terminal
// "completed" (with `result`) or "failed" (with `error`/`error_code`).
export type JobStatus = "queued" | "processing" | "completed" | "failed";

// Honest sub-phase the backend writes into `job.result.progress` while a
// tailor job is processing (update_job_progress). Drives the real stepper  - 
// no elapsed-time guessing. `verifying` arrives once the claim-verification
// pass ships; the UI treats unknown phases as "keep current step".
export type BackendTailorPhase =
  | "extracting_jd"
  | "selecting_base"
  | "tailoring"
  | "augmenting"
  | "verifying"
  | "finalizing";

export interface TailorJobProgress {
  phase: BackendTailorPhase;
  pct?: number;
  updated_at?: string;
}

// ─── Tailoring record + versioning types ──────────────────────────────────
export type VersionSource = "initial" | "regenerated" | "edited";

export type SavedAtsScore = {
  overall?: number | null;
  overall_unavailable?: boolean;
  schema_version?: number;
  assessment_version?: string;
};

export interface TailoringVersion {
  version_id: string;
  version_number: number;
  source: VersionSource;
  parent_version_id?: string | null;
  content_hash: string;
  created_at: string;
  /** Lists rely only on `overall`; full ATSScores rides along when the API
   * returns whole documents. Use atsOverall() from @/lib/atsScores. */
  ats_scores?: ATSScores | SavedAtsScore | null;
  user_feedback?: string | null;
  tailored_resume?: TailoredFullResume;
  files?: Record<
    string,
    {
      s3_key?: string;
      filename?: string;
      size_bytes?: number;
      rendered_at?: string;
      content_hash?: string;
    } | null
  >;
}

export type ApplicationStatus =
  | "saved"
  | "draft"
  | "applied"
  | "interviewing"
  | "offer"
  | "rejected"
  | "withdrawn"
  | "ghosted";

export interface ApplicationInfo {
  status?: ApplicationStatus;
  /** UTC instant the application was submitted. Answers "when". */
  applied_at?: string | null;
  /**
   * The civil day the application counts for, as "YYYY-MM-DD", frozen in the
   * user's timezone at confirmation time. Answers "which day" — deriving it
   * from `applied_at` at read time would shift an evening application into the
   * next day, and move it again whenever the user travels.
   */
  applied_date?: string | null;
  /** IANA zone that produced `applied_date`. */
  applied_tz?: string | null;
  next_action_date?: string | null;
  next_action_note?: string;
  notes?: string;
  recruiter_name?: string;
  recruiter_email?: string;
  recruiter_company?: string;
  job_url?: string;
  interview_dates?: string[];
  updated_at?: string;
  /** base = applied without a tailored resume; tailored = ATS score may exist. */
  resume_used?: "base" | "tailored";
  /** An unanswered "Did you apply?" prompt is waiting on this record. */
  confirmation_pending?: boolean;
  /**
   * The first time the application reached each stage, as ISO instants. The
   * status says where it is now; this says where it has been, so a rejection
   * after an interview still counts as an interview. Absent on older rows.
   */
  stage_dates?: Partial<Record<ApplicationStatus, string>> | null;
  /** When the user waved off the follow-up nudge for this application. */
  followup_dismissed_at?: string | null;
}

export type QDifficulty = "easy" | "medium" | "hard";
export type RoleType =
  | "coding"
  | "data"
  | "devops"
  | "design"
  | "pm"
  | "business"
  | "research"
  | "generic";

export interface InterviewPrepQuestion {
  question: string;
  why_asked?: string;
  answer_outline?: string;
  difficulty?: QDifficulty;
}

export interface RedFlagItem {
  question: string;
  answer_outline?: string;
  defense?: string;
  difficulty?: QDifficulty;
}

export interface CodingProblem {
  title: string;
  difficulty?: QDifficulty;
  problem_statement: string;
  constraints?: string[];
  examples?: { input: string; output: string; explanation?: string }[];
  hints?: string[];
  approach?: string;
  complexity?: string;
  skill_tags?: string[];
}

export interface CaseStudy {
  title: string;
  difficulty?: QDifficulty;
  scenario: string;
  subtasks?: string[];
  evaluation_criteria?: string[];
  hints?: string[];
}

export interface SystemDesignPrompt {
  title: string;
  difficulty?: QDifficulty;
  scope: string;
  requirements?: string[];
  suggested_components?: string[];
  discussion_points?: string[];
}

export interface DataChallenge {
  title: string;
  difficulty?: QDifficulty;
  scenario: string;
  deliverable?: string;
  hints?: string[];
}

export type PracticeQuestionResult = { difficulty: QDifficulty } & (
  | { category: 'behavioral' | 'technical' | 'company'; question: InterviewPrepQuestion }
  | { category: 'coding'; question: CodingProblem }
  | { category: 'system_design'; question: SystemDesignPrompt }
  | { category: 'case_study'; question: CaseStudy }
  | { category: 'data_challenge'; question: DataChallenge }
);

export interface InterviewPrepContent {
  role_type?: RoleType;
  elevator_pitch?: string;
  talking_points?: string[];
  behavioral_questions?: InterviewPrepQuestion[];
  technical_questions?: InterviewPrepQuestion[];
  company_specific?: InterviewPrepQuestion[];
  coding_problems?: CodingProblem[];
  case_studies?: CaseStudy[];
  system_design_prompts?: SystemDesignPrompt[];
  data_challenges?: DataChallenge[];
  gaps_to_address?: string[];
  questions_to_ask_them?: string[];
  red_flags?: (RedFlagItem | string)[];
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  at?: string;
}

export interface MockEvaluation {
  score: number;
  verdict: string;
  strengths: string[];
  improvements: string[];
  missing_points: string[];
  model_answer: string;
}

export interface InterviewPrepPack {
  content?: InterviewPrepContent;
  generated_at?: string;
  grounded_version_id?: string;
}

export interface TailoringRecord {
  record_id: string;
  user_email: string;
  jd_text?: string;
  jd_analysis?: {
    job_title?: string;
    company?: string;
    required_skills?: string[];
    keywords?: string[];
    location?: string;
    seniority?: string;
  };
  base_resume_filename?: string;
  base_resume_s3_key?: string;
  base_resume_id?: string;
  base_selection?: BaseResumeSelection;
  ats_scores?: SavedAtsScore | null;
  created_at: string;
  updated_at?: string;
  current_version_id?: string;
  versions?: TailoringVersion[];
  application?: ApplicationInfo;
  interview_prep?: InterviewPrepPack;
  /** Inventory / listing job_id when this record was tailored from a posting. */
  source_job_id?: string;
  /** `pipeline_stub` until a tailored resume is merged in. */
  source?: string;
  tailored_resume?: TailoredFullResume;
  /**
   * Present only on the tracker's slim `view=list` rows, where `versions` and
   * `tailored_resume` are never read. Consumers that need "is this an
   * untailored stub" must prefer these and fall back to the full fields.
   */
  version_count?: number;
  has_tailored_resume?: boolean;
}


// ─── Screener simulator (backend services/screener_sim.py) ────────────────
export type ScreenerVisibility = 'in_context' | 'listed_only' | 'not_visible';
export type ScreenerEvidence = 'proven' | 'listed' | 'confirmed' | 'implied' | 'gap' | 'unknown';

export interface ScreenerCriterion {
  id: string;
  term: string;
  kind: 'must' | 'nice';
  visibility: ScreenerVisibility;
  where: string;
  dates: string;
  span: string;
  recency_rank: number | null;
  lost_in_render: boolean;
  evidence: ScreenerEvidence;
  source_line: string;
  verdict: 'meets' | 'weak' | 'not_met';
  screener?: {
    verdict: 'meets' | 'not_met' | 'unclear';
    quote: string;
    quote_rejected: boolean;
    where: string;
    depth: string;
  } | null;
}

export interface ScreenerReport {
  version: string;
  status: 'ok' | 'partial' | 'skipped';
  mode?: 'deterministic' | 'full';
  archetype?: string;
  reason?: string;
  stale?: boolean;
  parse?: {
    status: 'ok' | 'issues' | 'unavailable';
    pages: number;
    chars: number;
    checks: { id: string; label: string; ok: boolean }[];
  };
  criteria?: ScreenerCriterion[];
  summary?: {
    must_total: number;
    must_visible: number;
    must_in_context: number;
    nice_total: number;
    nice_visible: number;
    grade: 'A' | 'B' | 'C' | 'D' | null;
    grade_basis: string;
  };
  fixes?: { criterion: string; term: string; kind: string; action: string; entry: string; source_line: string }[];
  gaps?: { criterion: string; term: string; kind: string; adjacent: boolean; question: string }[];
  warnings?: string[];
  patched?: { criterion: string; term: string; entry: string; action: string; text: string }[];
  lens?: {
    name: string;
    source: string;
    signals: {
      projects_total: number;
      projects_without_link: string[];
      estimated_link_deduction: [number, number];
      tutorial_projects: string[];
      ai_fluency_band: 'none' | 'listed_only' | 'built' | 'built_and_evaluated';
      ai_fluency_points: string;
      linkedin_bonus: number;
      portfolio_bonus: number;
      notes: string[];
    };
  };
  screener?: {
    apparent_level?: string;
    six_second_read?: string;
    reason_to_interview?: string;
    top_concern?: string;
    status?: string;
  };
}
