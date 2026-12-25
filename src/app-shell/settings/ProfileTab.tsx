/**
 * Full profile + career strategy (moved from classic /app ResumeParser).
 */
import { useEffect, useState, useRef } from "react";
import { CheckCircle2, ChevronDown, Loader2, LogOut, Sparkles } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { apiService } from "@/lib/api";
import { useLocation, useNavigate } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  settingsCardCls,
  settingsCardHintCls,
  settingsCardTitleCls,
  settingsHelpCls,
  settingsInputCls as inputCls,
  settingsLabelCls as labelCls,
  settingsSelectCls as selectCls,
  settingsTextareaCls as textareaCls,
} from "./settingsStyles";
import PasswordCard from "./PasswordCard";
import TimezoneCard from "./TimezoneCard";
import { PrivacySettingsSection } from "@/components/privacy/PrivacySettingsSection";

const ROLE_OPTIONS = [
  "Software Engineer",
  "Data Scientist",
  "Product Manager",
  "Designer",
  "DevOps Engineer",
  "Student",
  "Other",
];
const SECTOR_OPTIONS = [
  "Technology",
  "Finance",
  "Healthcare",
  "Education",
  "Government",
  "Consulting",
  "Other",
];
const WORK_MODE_OPTIONS = ["Remote", "Hybrid", "On-site", "Flexible"];
const SENIORITY_OPTIONS = [
  "Intern",
  "Junior",
  "Mid-level",
  "Senior",
  "Lead",
  "Manager",
  "Director",
];
const NOTICE_PERIOD_OPTIONS = ["Immediately", "2 weeks", "1 month", "2 months", "3 months+"];

export default function ProfileTab() {
  const navigate = useNavigate();
  const { hash, search } = useLocation();
  const section =
    hash === "#goals"
      ? "goals"
      : ["#account", "#privacy", "#delete-account"].includes(hash)
        ? "account"
        : "details";
  const [attempt, setAttempt] = useState(0);
  const [memoryFailed, setMemoryFailed] = useState(false);
  const originalNotes = useRef<Record<string, string>>({});
  const { user, updateProfile, logout } = useAuth();
  const [name, setName] = useState(user?.name || "");
  const [role, setRole] = useState(user?.role || "");
  const [sector, setSector] = useState(user?.sector || "");
  const [targetRole, setTargetRole] = useState("");
  const [targetLocations, setTargetLocations] = useState("");
  const [workMode, setWorkMode] = useState("");
  const [seniority, setSeniority] = useState("");
  const [noticePeriod, setNoticePeriod] = useState("");
  const [salaryRange, setSalaryRange] = useState("");
  const [portfolioFocus, setPortfolioFocus] = useState("");
  const [constraints, setConstraints] = useState("");
  const [memoryLoading, setMemoryLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingStrategy, setSavingStrategy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [strategySaved, setStrategySaved] = useState(false);
  const [error, setError] = useState("");
  const [strategyError, setStrategyError] = useState("");
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [autoFixPreview, setAutoFixPreview] = useState<{
    portfolioFocus: string;
    constraints: string;
  } | null>(null);

  useEffect(() => {
    let mounted = true;
    const loadMemory = async () => {
      setMemoryLoading(true);
      setMemoryFailed(false);
      const resp = await apiService.getMemoryNotes().catch(() => null);
      if (!mounted) return;
      setMemoryLoading(false);
      if (!resp?.data?.notes || resp.error) {
        setMemoryFailed(true);
        return;
      }
      originalNotes.current = { ...resp.data.notes };
      const notes = resp.data.notes;
      setTargetRole(notes["target_role"] || "");
      setTargetLocations(notes["target_locations"] || "");
      setWorkMode(notes["work_mode"] || "");
      setSeniority(notes["seniority"] || "");
      setNoticePeriod(notes["notice_period"] || "");
      setSalaryRange(notes["salary_range"] || "");
      setPortfolioFocus(notes["portfolio_focus"] || "");
      setConstraints(notes["constraints"] || "");
    };
    void loadMemory();
    return () => {
      mounted = false;
    };
  }, [attempt]);

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setSaved(false);
    const result = await updateProfile({
      name: name.trim() || undefined,
      role: role || undefined,
      sector: sector || undefined,
    });
    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setSaved(true);
  };

  const saveStrategy = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (savingStrategy || memoryLoading || memoryFailed) return;
    setSavingStrategy(true);
    setStrategyError("");
    setStrategySaved(false);
    setValidationErrors([]);

    const errs = validationChecks.filter((c) => !c.ok).map((c) => c.msg);
    if (errs.length > 0) {
      setSavingStrategy(false);
      setValidationErrors(errs);
      document.getElementById(validationChecks.find((c) => !c.ok)!.id)?.focus();
      return;
    }

    const pairs: Array<[string, string]> = [
      ["target_role", targetRole.trim()],
      ["target_locations", targetLocations.trim()],
      ["work_mode", workMode.trim()],
      ["seniority", seniority.trim()],
      ["notice_period", noticePeriod.trim()],
      ["salary_range", salaryRange.trim()],
      ["portfolio_focus", portfolioFocus.trim()],
      ["constraints", constraints.trim()],
    ];

    for (const [key, value] of pairs) {
      if ((originalNotes.current[key] ?? "").trim() === value) continue;
      const resp = await (
        value ? apiService.saveMemoryNote(key, value) : apiService.deleteMemoryNote(key)
      ).catch(() => null);
      if (!resp?.data?.ok || resp.error) {
        setSavingStrategy(false);
        setStrategyError(
          resp?.error ||
            "Some changes could not be saved. Try again to save the remaining changes.",
        );
        return;
      }
      originalNotes.current[key] = value;
    }

    setSavingStrategy(false);
    setStrategySaved(true);
  };

  const completion = (() => {
    const fields = [
      name.trim(),
      role.trim(),
      sector.trim(),
      targetRole.trim(),
      targetLocations.trim(),
      workMode.trim(),
      seniority.trim(),
      portfolioFocus.trim().length >= 20 ? portfolioFocus : "",
    ];
    const done = fields.filter(Boolean).length;
    return Math.round((done / fields.length) * 100);
  })();

  const salaryValid = (() => {
    const v = salaryRange.trim();
    if (!v) return true;
    return /^(\$?\d+[kK]?\s*-\s*\$?\d+[kK]?\s*(base|total|tc)?|\$?\d+[kK]?\+?\s*(base|total|tc)?)$/.test(
      v,
    );
  })();

  const locationTokens = targetLocations
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const locationsValid = targetLocations.trim().length === 0 || locationTokens.length <= 5;

  const constraintsTokens = constraints
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const constraintsValid = constraints.trim().length === 0 || constraintsTokens.length <= 8;

  const validationChecks = [
    { id: "strategy-target-role", ok: !!targetRole.trim(), msg: "Add a clear target role." },
    { id: "strategy-locations", ok: !!targetLocations.trim(), msg: "Add preferred locations." },
    { id: "strategy-work-mode", ok: !!workMode.trim(), msg: "Set work mode preference." },
    { id: "strategy-seniority", ok: !!seniority.trim(), msg: "Set seniority target." },
    {
      id: "strategy-comp",
      ok: salaryValid,
      msg: "Compensation target format looks invalid (try: 140k-180k base).",
    },
    {
      id: "strategy-locations",
      ok: locationsValid,
      msg: "Use at most 5 target locations, comma separated.",
    },
    {
      id: "strategy-constraints",
      ok: constraintsValid,
      msg: "Use at most 8 constraints, comma separated.",
    },
    {
      id: "strategy-portfolio",
      ok: portfolioFocus.trim().length >= 20,
      msg: "Portfolio focus should be at least 20 characters.",
    },
  ];

  const generateAutoFixSuggestions = () => {
    const target = [seniority, targetRole.trim() || role].filter(Boolean).join(" ");
    const improvedPortfolioFocus = [
      portfolioFocus.trim(),
      target && `Focus on projects relevant to ${target} roles.`,
      sector && `Highlight work related to ${sector}.`,
    ]
      .filter(Boolean)
      .join(" ");
    const improvedConstraints = [
      constraints.trim(),
      workMode && `Work mode: ${workMode}.`,
      targetLocations.trim() && `Preferred locations: ${targetLocations.trim()}.`,
      noticePeriod && `Notice period: ${noticePeriod}.`,
      salaryRange.trim() && `Compensation: ${salaryRange.trim()}.`,
    ]
      .filter(Boolean)
      .join(" ");

    setAutoFixPreview({
      portfolioFocus: improvedPortfolioFocus,
      constraints: improvedConstraints,
    });
  };

  const applyAutoFixSuggestions = () => {
    if (!autoFixPreview) return;
    setStrategySaved(false);
    setPortfolioFocus(autoFixPreview.portfolioFocus);
    setConstraints(autoFixPreview.constraints);
    setAutoFixPreview(null);
  };

  const selectChevron = (
    <ChevronDown
      className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
      aria-hidden="true"
    />
  );

  return (
    <Tabs
      value={section}
      activationMode="manual"
      onValueChange={(next) => navigate({ search, hash: next === "details" ? "" : "#" + next })}
    >
      <div className="mb-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className={settingsCardTitleCls}>Your profile</h2>
          {!memoryLoading && !memoryFailed && (
            <span className="text-caption font-medium tabular-nums text-muted-foreground">
              {completion}% complete
            </span>
          )}
        </div>
        {!memoryLoading && !memoryFailed && (
          <div
            role="progressbar"
            aria-label="Profile completion"
            aria-valuenow={completion}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-signal motion-safe:transition-[width]"
              style={{ width: completion + "%" }}
            />
          </div>
        )}
        <TabsList
          aria-label="Profile sections"
          className="grid h-auto w-full grid-cols-3 rounded-xl"
        >
          {(
            [
              ["details", "Personal"],
              ["goals", "Job goals"],
              ["account", "Account"],
            ] as const
          ).map(([key, label]) => (
            <TabsTrigger
              key={key}
              value={key}
              className="min-h-11 rounded-lg px-1 text-xs sm:text-sm motion-reduce:transition-none"
            >
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <p className={settingsCardHintCls}>
          {section === "details"
            ? "Edit your name, role, industry and time zone."
            : section === "goals"
              ? "Set your target role and work preferences for matching and tailoring."
              : "Manage your password, privacy and account data."}
        </p>
      </div>

      <TabsContent value="details" className="space-y-4">
        <form
          onChange={() => setSaved(false)}
          onSubmit={handleSave}
          aria-labelledby="profile-identity-title"
          className={cn(settingsCardCls, "space-y-5")}
        >
          <fieldset disabled={saving} className="min-w-0 space-y-3 sm:space-y-5">
            <h2 id="profile-identity-title" className={settingsCardTitleCls}>
              Personal details
            </h2>
            {/* Email (read-only) */}
            <div>
              <label htmlFor="profile-email" className={labelCls}>
                Email
              </label>
              <input
                id="profile-email"
                type="email"
                readOnly
                value={user?.email ?? ""}
                aria-describedby="profile-email-help"
                className={cn(inputCls, "bg-muted text-ink-muted")}
              />
              <p id="profile-email-help" className={settingsHelpCls}>
                Email cannot be changed
              </p>
            </div>

            <div>
              <label htmlFor="profile-name" className={labelCls}>
                Full name
              </label>
              <input
                id="profile-name"
                type="text"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your full name"
                className={inputCls}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
              <div>
                <label htmlFor="profile-role" className={labelCls}>
                  Role
                </label>
                <div className="relative">
                  <select
                    id="profile-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className={selectCls}
                  >
                    <option value="">Select a role</option>
                    {ROLE_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  {selectChevron}
                </div>
              </div>

              <div>
                <label htmlFor="profile-sector" className={labelCls}>
                  Industry
                </label>
                <div className="relative">
                  <select
                    id="profile-sector"
                    value={sector}
                    onChange={(e) => setSector(e.target.value)}
                    className={selectCls}
                  >
                    <option value="">Select an industry</option>
                    {SECTOR_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  {selectChevron}
                </div>
              </div>
            </div>

            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
            {saved && (
              <p className="flex items-center gap-1.5 text-sm text-success" role="status">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> Profile updated
              </p>
            )}

            <Button type="submit" disabled={saving} aria-busy={saving} className="min-h-11 w-full sm:w-auto">
              {saving ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden="true" />
                  Saving...
                </>
              ) : (
                "Save changes"
              )}
            </Button>
          </fieldset>
        </form>

        <TimezoneCard />
      </TabsContent>

      <TabsContent value="goals">
        {memoryLoading ? (
          <p role="status" className={settingsCardCls}>
            Loading job goals...
          </p>
        ) : memoryFailed ? (
          <div role="alert" className={cn(settingsCardCls, "space-y-3")}>
            <p>We could not load your saved job goals.</p>
            <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </div>
        ) : (
          <form
            onChange={() => {
              setStrategySaved(false);
              setValidationErrors([]);
              setAutoFixPreview(null);
            }}
            onSubmit={saveStrategy}
            aria-labelledby="profile-strategy-title"
            aria-busy={savingStrategy}
            className={settingsCardCls}
          >
            <fieldset className="min-w-0 space-y-5" disabled={savingStrategy}>
              <h2 id="profile-strategy-title" className={settingsCardTitleCls}>
                Job preferences
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="strategy-target-role" className={labelCls}>
                    Target role
                  </label>
                  <input
                    id="strategy-target-role"
                    value={targetRole}
                    onChange={(e) => setTargetRole(e.target.value)}
                    placeholder="e.g. Senior Backend Engineer"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="strategy-locations" className={labelCls}>
                    Preferred locations
                  </label>
                  <input
                    id="strategy-locations"
                    value={targetLocations}
                    onChange={(e) => setTargetLocations(e.target.value)}
                    placeholder="e.g. SF Bay Area, Remote (US)"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="strategy-work-mode" className={labelCls}>
                    Work mode
                  </label>
                  <div className="relative">
                    <select
                      id="strategy-work-mode"
                      value={workMode}
                      onChange={(e) => setWorkMode(e.target.value)}
                      className={selectCls}
                    >
                      <option value="">Select mode</option>
                      {WORK_MODE_OPTIONS.map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                    {selectChevron}
                  </div>
                </div>
                <div>
                  <label htmlFor="strategy-seniority" className={labelCls}>
                    Seniority
                  </label>
                  <div className="relative">
                    <select
                      id="strategy-seniority"
                      value={seniority}
                      onChange={(e) => setSeniority(e.target.value)}
                      className={selectCls}
                    >
                      <option value="">Select seniority</option>
                      {SENIORITY_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    {selectChevron}
                  </div>
                </div>
                <div>
                  <label htmlFor="strategy-notice" className={labelCls}>
                    Notice period (optional)
                  </label>
                  <div className="relative">
                    <select
                      id="strategy-notice"
                      value={noticePeriod}
                      onChange={(e) => setNoticePeriod(e.target.value)}
                      className={selectCls}
                    >
                      <option value="">Select notice period</option>
                      {NOTICE_PERIOD_OPTIONS.map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                    {selectChevron}
                  </div>
                </div>
                <div>
                  <label htmlFor="strategy-comp" className={labelCls}>
                    Compensation target (optional)
                  </label>
                  <input
                    id="strategy-comp"
                    value={salaryRange}
                    onChange={(e) => setSalaryRange(e.target.value)}
                    placeholder="e.g. 140k-180k base"
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="strategy-portfolio" className={labelCls}>
                  Portfolio focus (at least 20 characters)
                </label>
                <textarea
                  id="strategy-portfolio"
                  value={portfolioFocus}
                  onChange={(e) => setPortfolioFocus(e.target.value)}
                  rows={3}
                  placeholder="What should your portfolio emphasize? (e.g. distributed systems, DevOps impact, AI products)"
                  className={textareaCls}
                />
              </div>
              <div>
                <label htmlFor="strategy-constraints" className={labelCls}>
                  Requirements (optional)
                </label>
                <textarea
                  id="strategy-constraints"
                  value={constraints}
                  onChange={(e) => setConstraints(e.target.value)}
                  rows={3}
                  placeholder="e.g. No relocation, visa sponsorship required, no sales-heavy roles"
                  className={textareaCls}
                />
              </div>

              <p className={cn(settingsHelpCls, "mt-0 max-w-prose")}>
                Used to fit your matches and tailoring to your goals.
              </p>

              <div className="rounded-lg border border-border bg-muted p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-label-md text-foreground">Writing help</p>
                    <p className="mt-0.5 max-w-prose text-caption text-muted-foreground">
                      Preview wording based on the details above. Review it before saving.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!targetRole.trim() || !targetLocations.trim()}
                    onClick={generateAutoFixSuggestions}
                  >
                    <Sparkles aria-hidden="true" />
                    Generate suggestions
                  </Button>
                </div>
                {autoFixPreview && (
                  <div className="mt-4 space-y-3" role="region" aria-label="Suggested wording">
                    <div>
                      <p className="text-label-md text-foreground">Portfolio focus suggestion</p>
                      <p className="mt-1 max-w-prose whitespace-pre-wrap text-caption leading-relaxed text-ink-muted">
                        {autoFixPreview.portfolioFocus}
                      </p>
                    </div>
                    <div>
                      <p className="text-label-md text-foreground">Constraints suggestion</p>
                      <p className="mt-1 max-w-prose whitespace-pre-wrap text-caption leading-relaxed text-ink-muted">
                        {autoFixPreview.constraints}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={applyAutoFixSuggestions}
                      >
                        Apply suggestions
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setAutoFixPreview(null)}
                      >
                        Dismiss
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              {validationErrors.length > 0 && (
                <div
                  role="alert"
                  className="rounded-lg border border-destructive/30 bg-destructive/5 p-3"
                >
                  <p className="mb-1 text-label-md text-destructive">Before you save</p>
                  <ul className="list-inside list-disc space-y-1 text-caption text-destructive">
                    {validationErrors.map((v) => (
                      <li key={v}>{v}</li>
                    ))}
                  </ul>
                </div>
              )}

              {strategyError && (
                <p className="text-sm text-destructive" role="alert">
                  {strategyError}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="submit"
                  className="min-h-11 w-full sm:w-auto"
                  disabled={savingStrategy || memoryLoading}
                  aria-busy={savingStrategy}
                >
                  {savingStrategy ? (
                    <>
                      <Loader2 className="animate-spin" aria-hidden="true" />
                      Saving...
                    </>
                  ) : (
                    "Save job goals"
                  )}
                </Button>
                {strategySaved && (
                  <p className="flex items-center gap-1.5 text-sm text-success" role="status">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> Job goals saved
                  </p>
                )}
              </div>
            </fieldset>
          </form>
        )}
      </TabsContent>

      <TabsContent value="account" className="space-y-4">
        <PasswordCard />
        <PrivacySettingsSection />

        <section aria-labelledby="profile-account-title" className={settingsCardCls}>
          <h2 id="profile-account-title" className={cn(settingsCardTitleCls, "mb-3")}>
            Account
          </h2>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              logout();
              navigate("/login", { replace: true });
            }}
          >
            <LogOut aria-hidden="true" />
            Sign out
          </Button>
        </section>
      </TabsContent>
    </Tabs>
  );
}
