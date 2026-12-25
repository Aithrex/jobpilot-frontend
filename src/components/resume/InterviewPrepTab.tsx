import { useCallback, useEffect, useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { toast } from "sonner";
import { apiService } from "@/lib/api";
import type {
  InterviewPrepContent, InterviewPrepQuestion, TailoringRecord, QDifficulty,
} from "@/types/resume";
import { formatDate } from "@/components/resume/ResumeDashboard";
import { normalize, difficultyChip } from "./InterviewPrep/prepUtils";
import type { NormalizedPrep } from "./InterviewPrep/prepUtils";
import {
  Spinner, CopyButton, EmptyState,
  QuestionCard, BulletCard, CodingCard, CaseCard, SystemDesignCard, DataChallengeCard,
} from "./InterviewPrep/PracticeCards";
import { Link } from "react-router-dom";
import {
  AlertTriangle, BarChart3, Brain, Building2, Code2, Cog, Database, Flame, FlaskConical, GraduationCap,
  HelpCircle, Lightbulb, Mic, Network, Sparkles, Target, TrendingUp, type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { appPath } from "@/app-shell/nav.config";
import CoachChat from "./InterviewPrep/CoachChat";
import MockInterview from "./InterviewPrep/MockInterview";
import InterviewInsights from "./InterviewInsights";

type TopTab = "overview" | "questions" | "practical" | "edge" | "mock" | "coach" | "insights";
type QSubTab = "behavioral" | "technical" | "company" | "tough";
type PracticalSubTab = "coding" | "system_design" | "case_study" | "data_challenge";

// Lucide icons, not emoji: one icon system across the app, and a screen
// reader no longer announces "brain" or "fire" before every label.
const Q_SUBTABS: { key: QSubTab; label: string; icon: LucideIcon }[] = [
  { key: "behavioral", label: "Behavioral", icon: Brain },
  { key: "technical",  label: "Technical",  icon: Cog },
  { key: "company",    label: "Company",    icon: Building2 },
  { key: "tough",      label: "Tough Qs",   icon: Flame },
];

const PRACTICAL_SUBTABS: { key: PracticalSubTab; label: string; icon: LucideIcon }[] = [
  { key: "coding",         label: "Coding",        icon: Code2 },
  { key: "system_design",  label: "System design", icon: Network },
  { key: "case_study",     label: "Case studies",  icon: BarChart3 },
  { key: "data_challenge", label: "Data",          icon: Database },
];

const ROLE_LABELS: Record<string, string> = {
  coding: "Coding / SWE",
  data: "Data / ML",
  devops: "DevOps / SRE",
  design: "Design",
  pm: "Product / PM",
  business: "Business / Consulting",
  research: "Research",
  generic: "General",
};

interface InterviewPrepTabProps {
  /** Mounted inside the /next app shell - the shell already renders the page
      header + SubNav, so suppress the internal hero (the stat grid stays). */
  embedded?: boolean;
}

export default function InterviewPrepTab({ embedded }: InterviewPrepTabProps) {
  // Shell pages pass `embedded` via outlet context (the routes in App.tsx
  // mount this component without props); the legacy /app monolith passes
  // neither, so it renders unchanged.
  const shellCtx = useOutletContext<{ embedded?: boolean } | null>();
  const isEmbedded = embedded ?? shellCtx?.embedded ?? false;
  const [records, setRecords] = useState<TailoringRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [content, setContent] = useState<InterviewPrepContent | null>(null);
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [search, setSearch] = useState("");
  const [topTab, setTopTab] = useState<TopTab>("overview");
  const [qSub, setQSub] = useState<QSubTab>("behavioral");
  const [practicalSub, setPracticalSub] = useState<PracticalSubTab>("coding");
  const [diffFilter, setDiffFilter] = useState<QDifficulty | "all">("all");
  const [fetchingMore, setFetchingMore] = useState<string | null>(null); // key = category
  const [coachPrompt, setCoachPrompt] = useState<string | null>(null);

  // ── Load records
  useEffect(() => {
    (async () => {
      const resp = await apiService.listTailoringRecords();
      if (resp.data) {
        const list = (resp.data.records || []) as TailoringRecord[];
        setRecords(list);
        if (!selectedId && list.length > 0) setSelectedId(list[0].record_id);
      }
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = useMemo(
    () => records.find(r => r.record_id === selectedId) || null,
    [records, selectedId],
  );

  // ── Reviewed-items persistence (localStorage per record)
  const reviewedKey = selectedId ? `prep-reviewed:${selectedId}` : null;
  const [reviewed, setReviewed] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!reviewedKey) { setReviewed(new Set()); return; }
    try {
      const raw = localStorage.getItem(reviewedKey);
      setReviewed(raw ? new Set(JSON.parse(raw)) : new Set());
    } catch { setReviewed(new Set()); }
  }, [reviewedKey]);
  const toggleReviewed = useCallback((id: string) => {
    setReviewed(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      if (reviewedKey) {
        try {
          localStorage.setItem(reviewedKey, JSON.stringify([...next]));
        } catch {
          // Retain progress in memory when browser storage is unavailable.
        }
      }
      return next;
    });
  }, [reviewedKey]);

  // ── Load prep when selection changes
  useEffect(() => {
    if (!selectedId) { setContent(null); setGeneratedAt(null); return; }
    const rec = records.find(r => r.record_id === selectedId);
    const hasCached = rec?.interview_prep?.generated_at;
    if (!hasCached) { setContent(null); setGeneratedAt(null); return; }
    (async () => {
      const full = await apiService.getTailoringRecord(selectedId);
      const prep = full.data?.record?.interview_prep;
      if (prep?.content) { setContent(prep.content); setGeneratedAt(prep.generated_at || null); }
    })();
  }, [selectedId, records]);

  const handleGenerate = useCallback(async (force = false) => {
    if (!selectedId) return;
    setGenerating(true);
    const resp = await apiService.generateInterviewPrep(selectedId, { force });
    setGenerating(false);
    if (resp.error) { toast.error("Couldn't generate the interview prep", { description: resp.error }); return; }
    const prep = resp.data?.interview_prep;
    if (prep?.content) {
      setContent(prep.content);
      setGeneratedAt(prep.generated_at);
      toast.success(resp.data?.cached ? "Loaded cached prep" : "Prep generated");
      if (!resp.data?.cached) {
        setRecords(prev => prev.map(r =>
          r.record_id === selectedId
            ? { ...r, interview_prep: { generated_at: prep.generated_at, grounded_version_id: prep.grounded_version_id } }
            : r,
        ));
      }
    }
  }, [selectedId]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return records;
    return records.filter(r =>
      `${r.jd_analysis?.job_title || ""} ${r.jd_analysis?.company || ""}`.toLowerCase().includes(q),
    );
  }, [records, search]);

  const norm: NormalizedPrep | null = useMemo(() => normalize(content), [content]);

  // ── "Get another" - fetch a fresh question from backend, append to content
  const fetchAnother = useCallback(async (
    category: "behavioral" | "technical" | "company" | "coding" | "system_design" | "case_study" | "data_challenge",
    difficulty: QDifficulty,
  ) => {
    if (!selectedId) return;
    setFetchingMore(category);

    const seen: string[] = [];
    if (norm) {
      if (category === "behavioral") seen.push(...norm.behavioral.map(q => q.question));
      if (category === "technical") seen.push(...norm.technical.map(q => q.question));
      if (category === "company") seen.push(...norm.company.map(q => q.question));
      if (category === "coding") seen.push(...norm.coding.map(c => c.title));
      if (category === "system_design") seen.push(...norm.systemDesign.map(c => c.title));
      if (category === "case_study") seen.push(...norm.cases.map(c => c.title));
      if (category === "data_challenge") seen.push(...norm.data.map(c => c.title));
    }

    const r = await apiService.getPracticeQuestion(selectedId, {
      category, difficulty, seen_titles: seen.slice(-20),
    });
    setFetchingMore(null);
    if (r.error || !r.data?.question) {
      toast.error("Couldn't get another question", { description: r.error });
      return;
    }
    // Append into local content
    setContent(prev => {
      if (!prev) return prev;
      const next = { ...prev };
      const { category: questionCategory, question: q } = r.data!;
      switch (questionCategory) {
        case "behavioral":    next.behavioral_questions = [...(prev.behavioral_questions || []), q]; break;
        case "technical":     next.technical_questions  = [...(prev.technical_questions  || []), q]; break;
        case "company":       next.company_specific     = [...(prev.company_specific     || []), q]; break;
        case "coding":        next.coding_problems      = [...(prev.coding_problems      || []), q]; break;
        case "system_design": next.system_design_prompts = [...(prev.system_design_prompts || []), q]; break;
        case "case_study":    next.case_studies         = [...(prev.case_studies         || []), q]; break;
        case "data_challenge": next.data_challenges     = [...(prev.data_challenges      || []), q]; break;
      }
      return next;
    });
    toast.success("Added a fresh question");
  }, [selectedId, norm]);

  const askCoach = useCallback((prompt: string) => {
    setCoachPrompt(prompt);
    setTopTab("coach");
  }, []);

  // ── Difficulty filter helper
  const applyDiff = <T extends { difficulty?: QDifficulty }>(items: T[]): T[] => {
    if (diffFilter === "all") return items;
    return items.filter(x => x.difficulty === diffFilter);
  };

  const totalItems = norm ? (
    norm.behavioral.length + norm.technical.length + norm.company.length
    + norm.coding.length + norm.cases.length + norm.systemDesign.length + norm.data.length
    + norm.gaps.length + norm.tough.length + norm.asks.length + norm.talking.length
  ) : 0;
  const progress = totalItems > 0 ? Math.round((reviewed.size / totalItems) * 100) : 0;

  // Which practical sub-tabs have content / are worth showing?
  const practicalAvailable = norm ? {
    coding: norm.coding.length > 0,
    system_design: norm.systemDesign.length > 0,
    case_study: norm.cases.length > 0,
    data_challenge: norm.data.length > 0,
  } : null;
  const hasAnyPractical = practicalAvailable && Object.values(practicalAvailable).some(Boolean);

  // Auto-pick a practical subtab that has content
  useEffect(() => {
    if (!practicalAvailable) return;
    if (!practicalAvailable[practicalSub]) {
      const first = (Object.keys(practicalAvailable) as PracticalSubTab[]).find(k => practicalAvailable[k]);
      if (first) setPracticalSub(first);
    }
  }, [practicalAvailable, practicalSub]);

  if (loading) {
    return <div className="space-y-4" aria-busy="true"><div className="h-28 animate-pulse rounded-2xl bg-muted/60" /><div className="grid grid-cols-1 gap-4 md:grid-cols-[260px_1fr]"><div className="h-64 animate-pulse rounded-xl bg-muted/40" /><div className="h-64 animate-pulse rounded-2xl bg-muted/40" /></div></div>;
  }
  if (records.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-gradient-to-b from-primary/5 to-transparent p-10 text-center">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <Lightbulb className="h-6 w-6" aria-hidden="true" />
        </div>
        <p className="text-sm font-semibold text-foreground">No tailored resumes yet</p>
        <p className="mx-auto mt-1 max-w-prose text-xs text-muted-foreground">Tailor a resume to a job first. Your prep pack is built from that resume and job description.</p>
        <Button asChild className="mt-4 min-h-11">
          <Link to={appPath("resume", "tailor")}>Tailor a resume</Link>
        </Button>
      </div>
    );
  }

  type TopTabDef = { key: TopTab; label: string; icon: LucideIcon; show?: boolean };
  const TOP_TABS: TopTabDef[] = ([
    { key: "overview",  label: "Overview",    icon: Sparkles },
    { key: "questions", label: "Questions",   icon: HelpCircle },
    { key: "practical", label: "Practical",   icon: FlaskConical, show: !!hasAnyPractical },
    { key: "edge",      label: "Your edge",   icon: Target },
    { key: "mock",      label: "Mock interview", icon: Mic },
    { key: "coach",     label: "AI coach",    icon: GraduationCap },
    { key: "insights",  label: "Insights",    icon: TrendingUp },
  ] as TopTabDef[]).filter(t => t.show === undefined || t.show);

  return (
    <div className="space-y-4">
      <div className={`rounded-2xl border border-border bg-card p-4 shadow-soft${isEmbedded && !norm ? " hidden" : ""}`}>
        {/* Embedded in the /next shell the page h1 + SubNav already carry the
            title - keep only the functional stat grid. */}
        {!isEmbedded && (
          <>
            <h2 className="font-display text-h2 text-foreground">Interview Prep</h2>
            <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
              Question banks, timed mock answers with AI grading, and a coach that knows your resume and the job description.
            </p>
          </>
        )}
        {/* Progress on a generated pack. Before one exists these would be
            four zeros, so they wait for it. */}
        {norm && (
        <div className={`${isEmbedded ? "" : "mt-3 "}grid grid-cols-2 gap-2 sm:grid-cols-4`}>
          <div className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Selected role</p>
            <p className="truncate text-sm font-semibold text-primary">{selected?.jd_analysis?.job_title || "None"}</p>
          </div>
          <div className="rounded-lg border border-border bg-muted/40 px-3 py-2">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Questions</p>
            <p className="text-sm font-semibold text-foreground">{norm ? norm.behavioral.length + norm.technical.length + norm.company.length : 0}</p>
          </div>
          <div className="rounded-lg border border-success/20 bg-success/5 px-3 py-2">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Reviewed</p>
            <p className="text-sm font-semibold text-success">{reviewed.size}/{totalItems}</p>
          </div>
          <div className="rounded-lg border border-border bg-muted/40 px-3 py-2">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Coverage</p>
            <p className="text-sm font-semibold text-foreground">{progress}%</p>
          </div>
        </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[260px_1fr] gap-4">
        {/* Record picker */}
        <aside className="rounded-xl border border-border bg-card p-2 space-y-1 max-h-[80vh] overflow-y-auto md:sticky md:top-20 shadow-soft">
          <div className="relative mb-1">
            <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
            </svg>
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search records..."
              className="w-full pl-8 pr-2 py-2 rounded-md bg-muted border border-input text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/30"
            />
          </div>
          {filteredRecords.map(r => {
            const isSel = r.record_id === selectedId;
            const hasPrep = !!r.interview_prep?.generated_at;
            return (
              <button
                key={r.record_id}
                onClick={() => setSelectedId(r.record_id)}
                className={`w-full text-left px-3 py-2.5 rounded-md transition-colors ${isSel ? "bg-primary/10 border border-primary/30 shadow-soft" : "hover:bg-accent border border-transparent"}`}
              >
                <p className="text-sm font-medium text-foreground truncate">{r.jd_analysis?.job_title || "Untitled"}</p>
                <p className="text-xs text-muted-foreground truncate mt-0.5">
                  {r.jd_analysis?.company && r.jd_analysis.company !== "Not specified" ? r.jd_analysis.company : "Company not listed"}
                  <span className="mx-1">·</span>
                  {formatDate(r.created_at || "")}
                </p>
                {hasPrep && (
                  <span className="mt-1.5 inline-block text-xs px-1.5 py-0.5 rounded bg-success/10 text-success border border-success/25 font-medium">Prep ready</span>
                )}
              </button>
            );
          })}
        </aside>

        {/* Main */}
        <main className="space-y-4">
          {!selected ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              Select a tailoring record to view or generate its prep pack.
            </div>
          ) : (
            <>
              {/* Title / generate card */}
              <div className="rounded-2xl border border-border bg-gradient-to-br from-primary/5 via-card to-card p-5 shadow-soft">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <p className="overline">Prep for</p>
                    <p className="font-display text-xl font-bold text-foreground mt-1 leading-snug">
                      {selected.jd_analysis?.job_title || "Untitled role"}
                      {selected.jd_analysis?.company && selected.jd_analysis.company !== "Not specified" && (
                        <span className="text-muted-foreground font-normal"> at {selected.jd_analysis.company}</span>
                      )}
                    </p>
                    <p className="text-caption text-muted-foreground mt-1.5 flex items-center gap-2 flex-wrap">
                      <span>{generatedAt ? `Generated ${formatDate(generatedAt)}` : "No prep generated yet"}</span>
                      {norm?.role_type && (
                        <>
                          <span>·</span>
                          <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/25 text-caption-sm font-semibold">{ROLE_LABELS[norm.role_type] || norm.role_type}</span>
                        </>
                      )}
                      {totalItems > 0 && (
                        <>
                          <span>·</span>
                          <span className="text-success font-semibold">{reviewed.size}</span>
                          <span>of {totalItems} reviewed</span>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {content && (
                      <button
                        onClick={() => handleGenerate(true)}
                        disabled={generating}
                        className="px-3.5 py-2 rounded-md text-sm font-medium text-muted-foreground border border-border hover:text-foreground hover:border-muted-foreground/40 disabled:opacity-50"
                      >{generating ? "Regenerating..." : "Regenerate"}</button>
                    )}
                    {!content && (
                      <button
                        onClick={() => handleGenerate(false)}
                        disabled={generating}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-sm font-medium text-primary-foreground bg-primary hover:bg-primary/90 disabled:opacity-50 shadow-soft"
                      >{generating && <Spinner />} {generating ? "Generating prep..." : "Generate prep"}</button>
                    )}
                  </div>
                </div>

                {totalItems > 0 && (
                  <div className="mt-4">
                    <div className="h-1 rounded-full bg-muted overflow-hidden">
                      <div className="h-full bg-primary transition-all duration-500" style={{ width: `${progress}%` }} />
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">{progress}% reviewed</p>
                  </div>
                )}
              </div>

              {!content && !generating && (
                <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground leading-relaxed">
                  Click <b>Generate prep</b> to build an interview pack for this role. Role-adaptive questions, coding, case and system-design problems, plus the AI coach.
                </div>
              )}
              {generating && !content && (
                <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground flex items-center justify-center gap-2 shadow-soft">
                  <Spinner /> Generating prep. Usually 15 to 30 seconds for a full pack.
                </div>
              )}

              {content && norm && (
                <>
                  {/* Top-level tabs */}
                  <div className="flex items-center gap-1 overflow-x-auto border-b border-border pb-0.5 sticky top-0 z-10 bg-background/90 backdrop-blur-sm">
                    {TOP_TABS.map(t => {
                      const isActive = topTab === t.key;
                      return (
                        <button
                          key={t.key}
                          type="button"
                          onClick={() => setTopTab(t.key)}
                          aria-pressed={isActive}
                          className={`shrink-0 inline-flex min-h-11 items-center gap-2 px-4 py-2.5 rounded-t-lg text-sm font-medium transition-colors border-b-2 ${
                            isActive
                              ? "border-primary text-foreground bg-primary/10"
                              : "border-transparent text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <t.icon className="h-4 w-4 shrink-0" aria-hidden="true" />{t.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="pt-2">
                    {/* ── Overview ── */}
                    {topTab === "overview" && (
                      <div className="space-y-4">
                        {norm.pitch && (
                          <div className="rounded-xl border border-primary/25 bg-primary/5 p-5">
                            <div className="flex items-center gap-2 mb-2.5">
                              <Mic className="h-4 w-4 text-primary" aria-hidden="true" />
                              <p className="text-xs font-bold uppercase tracking-wider text-primary">Elevator pitch</p>
                              <span className="text-xs text-muted-foreground">· open with this</span>
                              <div className="flex-1" />
                              <CopyButton text={norm.pitch} />
                            </div>
                            <p className="text-body-md text-foreground leading-relaxed">{norm.pitch}</p>
                          </div>
                        )}

                        {norm.talking.length > 0 && (
                          <div>
                            <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-2">Talking points</p>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                              {norm.talking.map((t, i) => (
                                <BulletCard key={i} index={i} text={t} accent="purple"
                                  reviewed={reviewed.has(`tp-${i}`)}
                                  onToggleReviewed={() => toggleReviewed(`tp-${i}`)} />
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Section counts as jump-links */}
                        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
                          {[
                            { label: "Behavioral",   count: norm.behavioral.length,   tab: "questions", sub: "behavioral", icon: Brain },
                            { label: "Technical",    count: norm.technical.length,    tab: "questions", sub: "technical",  icon: Cog },
                            { label: "Company",      count: norm.company.length,      tab: "questions", sub: "company",    icon: Building2 },
                            { label: "Tough Qs",     count: norm.tough.length,        tab: "questions", sub: "tough",      icon: Flame },
                            { label: "Coding",       count: norm.coding.length,       tab: "practical", sub: "coding",     icon: Code2 },
                            { label: "System design",count: norm.systemDesign.length, tab: "practical", sub: "system_design", icon: Network },
                            { label: "Case studies", count: norm.cases.length,        tab: "practical", sub: "case_study", icon: BarChart3 },
                            { label: "Data",         count: norm.data.length,         tab: "practical", sub: "data_challenge", icon: Database },
                          ].filter(x => x.count > 0).map(x => (
                            <button
                              key={x.label}
                              type="button"
                              onClick={() => { setTopTab(x.tab as TopTab); if (x.tab === "questions") setQSub(x.sub as QSubTab); if (x.tab === "practical") setPracticalSub(x.sub as PracticalSubTab); }}
                              className="rounded-lg border border-border bg-card px-4 py-3 text-left hover:border-primary/40 hover:bg-primary/5 transition-colors"
                            >
                              <div className="flex items-center gap-1.5">
                                <x.icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                                <p className="text-sm font-semibold text-foreground">{x.label}</p>
                              </div>
                              <p className="text-2xl font-bold text-foreground tabular-nums mt-1">{x.count}</p>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* ── Questions ── */}
                    {topTab === "questions" && (
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <div className="inline-flex rounded-lg bg-muted p-0.5 border border-border">
                            {Q_SUBTABS.map(s => (
                              <button
                                key={s.key}
                                type="button"
                                onClick={() => setQSub(s.key)}
                                aria-pressed={qSub === s.key}
                                className={`hit-target inline-flex items-center gap-1.5 px-3.5 py-1.5 text-caption font-medium rounded capitalize ${qSub === s.key ? "bg-background text-foreground shadow-soft" : "text-muted-foreground"}`}
                              >
                                <s.icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{s.label}
                              </button>
                            ))}
                          </div>
                          <DifficultyFilter value={diffFilter} onChange={setDiffFilter} />
                          <div className="flex-1" />
                          {qSub !== "tough" && (
                            <GetAnotherButton
                              loading={fetchingMore === qSub}
                              difficulty={diffFilter === "all" ? "medium" : diffFilter}
                              onClick={(d) => fetchAnother(qSub, d)}
                            />
                          )}
                        </div>
                        {qSub === "behavioral" && (
                          <QuestionList
                            items={applyDiff(norm.behavioral)}
                            keyPrefix="b"
                            reviewed={reviewed} toggleReviewed={toggleReviewed}
                            emptyLabel="behavioral questions"
                            onPractice={() => setTopTab("mock")}
                            onAskCoach={askCoach}
                          />
                        )}
                        {qSub === "technical" && (
                          <QuestionList items={applyDiff(norm.technical)} keyPrefix="t"
                            reviewed={reviewed} toggleReviewed={toggleReviewed}
                            emptyLabel="technical questions" onAskCoach={askCoach} />
                        )}
                        {qSub === "company" && (
                          <QuestionList items={applyDiff(norm.company)} keyPrefix="c"
                            reviewed={reviewed} toggleReviewed={toggleReviewed}
                            emptyLabel="company questions" onAskCoach={askCoach} />
                        )}
                        {qSub === "tough" && (
                          <QuestionList items={applyDiff(norm.tough)} keyPrefix="tough"
                            reviewed={reviewed} toggleReviewed={toggleReviewed}
                            emptyLabel="tough questions" onAskCoach={askCoach} />
                        )}
                      </div>
                    )}

                    {/* ── Practical ── */}
                    {topTab === "practical" && practicalAvailable && (
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <div className="inline-flex rounded-lg bg-muted p-0.5 border border-border">
                            {PRACTICAL_SUBTABS.filter(s => practicalAvailable[s.key]).map(s => (
                              <button
                                key={s.key}
                                type="button"
                                onClick={() => setPracticalSub(s.key)}
                                aria-pressed={practicalSub === s.key}
                                className={`hit-target inline-flex items-center gap-1.5 px-3.5 py-1.5 text-caption font-medium rounded ${practicalSub === s.key ? "bg-background text-foreground shadow-soft" : "text-muted-foreground"}`}
                              >
                                <s.icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{s.label}
                              </button>
                            ))}
                          </div>
                          <DifficultyFilter value={diffFilter} onChange={setDiffFilter} />
                          <div className="flex-1" />
                          <GetAnotherButton
                            loading={fetchingMore === practicalSub}
                            difficulty={diffFilter === "all" ? "medium" : diffFilter}
                            onClick={(d) => fetchAnother(practicalSub, d)}
                          />
                        </div>

                        {practicalSub === "coding" && (
                          <CardList items={applyDiff(norm.coding)} empty="coding problems">
                            {(p, i) => (
                              <CodingCard p={p} index={i}
                                reviewed={reviewed.has(`code-${i}`)}
                                onToggleReviewed={() => toggleReviewed(`code-${i}`)}
                                onAskCoach={askCoach} />
                            )}
                          </CardList>
                        )}
                        {practicalSub === "system_design" && (
                          <CardList items={applyDiff(norm.systemDesign)} empty="system design prompts">
                            {(p, i) => (
                              <SystemDesignCard p={p} index={i}
                                reviewed={reviewed.has(`sd-${i}`)}
                                onToggleReviewed={() => toggleReviewed(`sd-${i}`)}
                                onAskCoach={askCoach} />
                            )}
                          </CardList>
                        )}
                        {practicalSub === "case_study" && (
                          <CardList items={applyDiff(norm.cases)} empty="case studies">
                            {(c, i) => (
                              <CaseCard c={c} index={i}
                                reviewed={reviewed.has(`case-${i}`)}
                                onToggleReviewed={() => toggleReviewed(`case-${i}`)}
                                onAskCoach={askCoach} />
                            )}
                          </CardList>
                        )}
                        {practicalSub === "data_challenge" && (
                          <CardList items={applyDiff(norm.data)} empty="data challenges">
                            {(d, i) => (
                              <DataChallengeCard d={d} index={i}
                                reviewed={reviewed.has(`data-${i}`)}
                                onToggleReviewed={() => toggleReviewed(`data-${i}`)}
                                onAskCoach={askCoach} />
                            )}
                          </CardList>
                        )}
                      </div>
                    )}

                    {/* ── Edge: gaps + asks ── */}
                    {topTab === "edge" && (
                      <div className="space-y-4">
                        {norm.gaps.length > 0 && (
                          <div>
                            <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-warning"><AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />Gaps to close</p>
                            <div className="space-y-1.5">
                              {norm.gaps.map((g, i) => (
                                <BulletCard key={i} index={i} text={g} accent="amber"
                                  reviewed={reviewed.has(`g-${i}`)} onToggleReviewed={() => toggleReviewed(`g-${i}`)} />
                              ))}
                            </div>
                          </div>
                        )}
                        {norm.asks.length > 0 && (
                          <div>
                            <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-muted"><HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />Questions to ask them</p>
                            <div className="space-y-1.5">
                              {norm.asks.map((a, i) => (
                                <BulletCard key={i} index={i} text={a} accent="blue"
                                  reviewed={reviewed.has(`a-${i}`)} onToggleReviewed={() => toggleReviewed(`a-${i}`)} />
                              ))}
                            </div>
                          </div>
                        )}
                        {norm.gaps.length === 0 && norm.asks.length === 0 && <EmptyState label="edge notes" />}
                      </div>
                    )}

                    {/* ── Mock Interview ── */}
                    {topTab === "mock" && (
                      <MockInterview recordId={selected.record_id} prep={norm} />
                    )}

                    {/* ── AI Coach ── */}
                    {topTab === "coach" && (
                      <div className="h-[calc(100dvh-14rem)] min-h-[480px] max-h-[820px]">
                        <CoachChat
                          recordId={selected.record_id}
                          externalPrompt={coachPrompt}
                          onClearExternal={() => setCoachPrompt(null)}
                        />
                      </div>
                    )}

                    {/* ── Interview Pattern Coach: cross-role insights (Pillar D) ── */}
                    {topTab === "insights" && <InterviewInsights onStartMock={() => setTopTab("mock")} />}
                  </div>
                </>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

// ─── Small helpers ────────────────────────────────────────────────────────

function DifficultyFilter({
  value, onChange,
}: {
  value: QDifficulty | "all";
  onChange: (v: QDifficulty | "all") => void;
}) {
  const opts: { key: QDifficulty | "all"; label: string }[] = [
    { key: "all", label: "All" },
    { key: "easy", label: "Easy" },
    { key: "medium", label: "Medium" },
    { key: "hard", label: "Hard" },
  ];
  return (
    <div className="inline-flex rounded-lg bg-muted p-0.5 border border-border">
      {opts.map(o => {
        const active = value === o.key;
        const chip = o.key === "all" ? { cls: "" } : difficultyChip(o.key);
        return (
          <button
            key={o.key}
            onClick={() => onChange(o.key)}
            className={`px-2.5 py-1 text-xs font-medium rounded ${active ? (o.key === "all" ? "bg-background text-foreground shadow-soft" : `${chip.cls} border-0 shadow-soft`) : "text-muted-foreground"}`}
          >{o.label}</button>
        );
      })}
    </div>
  );
}

function GetAnotherButton({
  loading, difficulty, onClick,
}: {
  loading: boolean;
  difficulty: QDifficulty;
  onClick: (d: QDifficulty) => void;
}) {
  return (
    <button
      onClick={() => onClick(difficulty)}
      disabled={loading}
      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium text-primary-foreground bg-primary hover:bg-primary/90 disabled:opacity-50 shadow-soft"
      title={`Generate a new ${difficulty} question`}
    >
      {loading ? <Spinner className="w-3 h-3" /> : <span>+</span>} Get another
    </button>
  );
}

function QuestionList({
  items, keyPrefix, reviewed, toggleReviewed, emptyLabel, onPractice, onAskCoach,
}: {
  items: InterviewPrepQuestion[];
  keyPrefix: string;
  reviewed: Set<string>;
  toggleReviewed: (id: string) => void;
  emptyLabel: string;
  onPractice?: () => void;
  onAskCoach?: (prompt: string) => void;
}) {
  if (items.length === 0) return <EmptyState label={emptyLabel} />;
  return (
    <div className="space-y-2">
      {items.map((q, i) => (
        <QuestionCard
          key={`${keyPrefix}-${i}`}
          q={q}
          index={i}
          reviewed={reviewed.has(`${keyPrefix}-${i}`)}
          onToggleReviewed={() => toggleReviewed(`${keyPrefix}-${i}`)}
          onPractice={onAskCoach ? () => onAskCoach(`Let's drill this behavioral question together. Question: "${q.question}". Start by asking me to answer, then give me feedback STAR-style.`) : onPractice}
        />
      ))}
    </div>
  );
}

function CardList<T>({
  items, empty, children,
}: {
  items: T[];
  empty: string;
  children: (item: T, index: number) => React.ReactNode;
}) {
  if (items.length === 0) return <EmptyState label={empty} />;
  return (
    <div className="space-y-2">
      {items.map((it, i) => (
        <div key={i}>{children(it, i)}</div>
      ))}
    </div>
  );
}
