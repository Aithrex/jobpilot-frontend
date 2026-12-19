// Privacy policy for the ApplyPilot Chrome extension. Served at
// /applypilot/privacy and linked from the Chrome Web Store listing.
//
// Token-driven like every other page, so it reads correctly in both themes
// (it used to hard-code light grays, which went unreadable in dark mode).

import { Check } from 'lucide-react';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="font-display text-h2 text-foreground">{title}</h2>
      <div className="mt-3 max-w-prose space-y-3 text-body-md leading-relaxed text-foreground">{children}</div>
    </section>
  );
}

export default function ApplyPilotPrivacy() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <main className="mx-auto max-w-3xl px-6 py-16">
        <div className="flex items-center gap-3">
          <div
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"
            aria-hidden="true"
          >
            <Check className="h-5 w-5" strokeWidth={2.5} />
          </div>
          <div>
            <h1 className="font-display text-h1 text-foreground">ApplyPilot Privacy Policy</h1>
            <p className="text-body-sm text-muted-foreground">Last updated December 19, 2026</p>
          </div>
        </div>

        <p className="mt-6 max-w-prose text-body-md leading-relaxed text-foreground">
          ApplyPilot ("the extension") helps you fill job-application forms and draft answers to
          application questions. This policy explains what data it handles and where that data goes.
        </p>

        <Section title="What the extension stores">
          <p>The extension stores the following <strong>locally in your browser</strong> using extension storage and IndexedDB:</p>
          <ul className="list-disc pl-6 space-y-1">
            <li><strong>Your profile vault</strong>: name, contact details, address, links, skills, certifications, projects, education, experience, work-authorization answers, custom field answers and optional writing samples.</li>
            <li><strong>Your sign-in token</strong>: a session token (JWT) issued by your account, used to authenticate requests to the backend. It is stored only on your device.</li>
            <li><strong>Application data</strong> includes saved answers, documents, tracked applications, reminders and jobs found by Job Radar. If you choose to store job-site sign-ins, passwords are encrypted locally and filled only on that site at your request. They are excluded from backups.</li>
            <li><strong>Settings</strong>: the backend URL and your autofill preferences.</li>
          </ul>
          <p>We do not sell your data. The features below use some of this information to help you find jobs, apply and track responses.</p>
        </Section>

        <Section title="What the extension sends, and to whom">
          <p>ApplyPilot uses the Aspirely API for the following features.</p>
          <ul className="list-disc pl-6 space-y-1">
            <li>When you choose <strong>Share with Aspirely</strong>, the popup sends the public job link shown to you with your signed-in request. It removes tracking parameters. Your name, application status and form answers stay out of the shared listing. Aspirely may keep unverified links for 30 days after the last submission.</li>
            <li>After setup and sign-in, ApplyPilot also checks postings automatically on supported job sites. Aspirely receives the job link and may receive the public posting details, including the title, company, location and description. This tells Aspirely which openings you viewed. You can withdraw consent in Options or sign out of both Aspirely and ApplyPilot.</li>
            <li><strong>When you sign in:</strong> your email and password are sent to the backend's authentication endpoint to obtain a session token.</li>
            <li><strong>When you click "Sync profile":</strong> the extension requests your profile data (resume, projects, skills, work authorization) from the backend to seed your local vault.</li>
            <li>When you request a written answer, ApplyPilot sends the question, job text, profile facts and relevant optional writing samples to Aspirely. Google Gemini on Vertex AI processes this information. Aspirely saves questions and generated drafts in your answer history. Clear the samples and save your profile to stop including them in future requests.</li>
            <li>When you request tailoring, Aspirely receives the job description and uses your resume to create and score a version for that job. Tracker sync sends applications only if you turn it on.</li>
            <li>After you accept setup, Job Radar searches public Workday pages without your login cookies. For participating accounts, it sends public listings and descriptions to Aspirely while signed in. Turn off searches in Options under Job Radar.</li>
            <li>If you add an OpenRouter key, the extension stores it encrypted locally and can send it with redacted form labels and options to OpenRouter for field recognition and choice matching.</li>
          </ul>
          <p>The popup hides job sharing in private windows. Sharing a link does not submit an application.</p>
        </Section>

        <Section title="What the extension does NOT do">
          <ul className="list-disc pl-6 space-y-1">
            <li>It does not track your browsing across sites.</li>
            <li>It does not collect analytics or telemetry.</li>
            <li>The manual share button does not send form fields or page contents.</li>
            <li>It does not use information from the extension for advertising.</li>
          </ul>
        </Section>

        <Section title="Permissions">
          <ul className="list-disc pl-6 space-y-1">
            <li><strong>storage</strong>: to save your profile vault, token, and settings locally.</li>
            <li><strong>activeTab / scripting</strong> lets the extension help fill forms and preview the public job link on your current tab.</li>
            <li>Host access lets ApplyPilot work on supported job sites, contact Aspirely and optionally contact OpenRouter. You can allow additional sites individually.</li>
            <li>Local document storage uses unlimitedStorage. The side panel and context menus provide job and form actions. Alarms and notifications support reminders, searches and background checks.</li>
          </ul>
        </Section>

        <Section title="Your control">
          <ul className="list-disc pl-6 space-y-1">
            <li>You can view and edit all stored data on the extension's Options page.</li>
            <li>Sign out in Options and on aspirely.me to stop automatic sharing. You can also withdraw consent in Options.</li>
            <li>Uninstalling the extension removes all locally-stored data.</li>
          </ul>
        </Section>

        <Section title="AI processing">
          <p>
            ApplyPilot filters known contact details before requesting a draft. Keep confidential information out of writing samples. Review every generated answer
            before submitting it. You are responsible for the content you submit on applications.
          </p>
        </Section>

        <Section title="Limited use">
          <p>Our use and transfer of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.</p>
        </Section>

        <Section title="Contact">
          <p>Questions about this policy: <a className="font-medium text-primary underline underline-offset-4 decoration-primary/40 hover:decoration-primary" href="mailto:harshith.siddardha@gmail.com">harshith.siddardha@gmail.com</a></p>
        </Section>
      </main>
    </div>
  );
}
