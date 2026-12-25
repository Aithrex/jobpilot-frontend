// Run from the frontend after pnpm build. No server, credentials or network needed.
// node scripts/ui-release-smoke.mjs [dist directory] [evidence directory]
// Set UI_CHROME to a Chrome executable if Playwright's browser is not installed.
// Set UI_HOME_SAMPLES=20 to time Home with a delayed readiness response.
// Use UI_BROWSER=firefox or webkit to repeat the same checks on other engines.
import { chromium, firefox, webkit } from 'playwright';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { releaseFixtures } from './ui-release-fixtures.mjs';
import { exercise, adminChecks } from './ui-release-actions.mjs';

const extended = process.env.UI_EXTENDED === '1';
const only = process.env.UI_ROUTES?.split(',');
const widths = process.env.UI_WIDTHS?.split(',').map(Number) ?? [360, 768, 1440];

const dist = path.resolve(process.argv[2] ?? 'dist');
const output = path.resolve(process.argv[3] ?? path.join(os.tmpdir(), 'aspirely-ui-check'));
const samples = Number(process.env.UI_HOME_SAMPLES ?? 0);
assert(Number.isInteger(samples) && samples >= 0 && samples <= 100, 'Use 1 to 100 Home samples');
await mkdir(output, { recursive: true });
const origin = 'https://aspirely.test';
const email = 'river@example.test';
const now = new Date().toISOString();
const pipeline = {
  total: 5,
  by_status: { applied: 3, rejected: 2 },
  reached_interview: 1,
  reached_offer: 0,
  in_progress: 3,
  last_updated_at: now,
};
const profile = {
  email,
  name: 'River Doe',
  role: 'Designer',
  sector: 'Technology',
  onboarded: true,
  plan: 'free',
  auth_providers: ['password'],
  is_admin: true,
};
const fixtures = {
  '/resume/guest/onboard': {
    guest_id: 'test-guest',
    job_id: 'parse-fixture',
    device_token: 'test-device',
  },
  '/resume/guest/job/parse-fixture': {
    status: 'completed',
    result: {
      parsed_resume: { structured: {} },
      guest: { tailors_used: 0, tailors_limit: 1 },
    },
  },
  '/jobs/guest/matches': {
    jobs: [
      {
        title: 'Fixture designer',
        company: 'Example studio',
        match_id: 'test-match',
        match_score: 80,
        location: 'Remote',
        matched_skills: ['Design'],
        source: 'greenhouse',
      },
    ],
    cached: true,
    min_score: 60,
    date: now.slice(0, 10),
  },
  '/auth/verify': { email, valid: true },
  '/auth/profile': profile,
  '/resume/overview': {
    applications: { total: 5, by_status: pipeline.by_status, interviewing: 0, offers: 0 },
  },
  '/resume/career-readiness': { overall: 77, dimensions: [], band: 'good' },
  '/resume/tailoring-records': { records: [], total: 0 },
  '/resume/pipeline/funnel': {
    stages: [],
    conversion: {
      applied_to_interview: 0,
      interview_to_offer: 0,
      applied_to_offer: 0,
    },
    untracked_stages: [],
  },
  '/resume/versions': { versions: [] },
  '/resume/career-copilot/memory': { notes: { target_role: 'Designer' } },
  '/admin/stats': {
    total_users: 124,
    users_7d: 8,
    users_30d: 27,
    total_tailoring_sessions: 567,
    tailoring_7d: 10,
    tailoring_30d: 42,
    total_base_resumes: 67,
    total_parsed_resumes: 54,
    total_versions: 81,
    legacy_generated_resumes: 23,
    total_interview_prep_packs: 12,
    pipeline,
    sign_ins: {
      accounts: { '24h': 6, '7d': 23, '30d': 60 },
      measured_at: now,
      latest: [{ name: 'River Doe', email, last_login: now }],
    },
  },
  '/admin/users': { users: [{ ...profile, pipeline, last_login: now }], has_more: false },
};

if (extended) Object.assign(fixtures, releaseFixtures(profile, pipeline, now));

// Use the router tree as the inventory, including aliases and the catch-all.
const source = ts.createSourceFile(
  'App.tsx',
  await readFile('src/App.tsx', 'utf8'),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const routes = new Set();
function visit(node, parent = '') {
  const tag = ts.isJsxElement(node)
    ? node.openingElement
    : ts.isJsxSelfClosingElement(node)
      ? node
      : null;
  if (tag?.tagName.getText() === 'Route') {
    const segment = tag.attributes.properties.find((a) => a.name?.getText() === 'path')?.initializer
      ?.text;
    if (segment) {
      parent = segment.startsWith('/') ? segment : parent + '/' + segment;
      routes.add(parent.replace('/next/*', '/next/home').replace('/*', '/missing-page'));
    }
  }
  node.forEachChild((child) => visit(child, parent));
}
visit(source);
const engine = process.env.UI_BROWSER ?? 'chromium';
const engines = { chromium, firefox, webkit };
assert(Object.hasOwn(engines, engine), 'Use chromium, firefox or webkit');
const browser = await engines[engine].launch(
  engine === 'chromium' && process.env.UI_CHROME ? { executablePath: process.env.UI_CHROME } : {},
);
const results = [];
async function inspect(route, width, theme, full) {
  const signed =
    route.startsWith('/app/') ||
    ['/app', '/admin', '/next/home', '/home', '/resume-parser'].includes(route);
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    hasTouch: width < 768,
    reducedMotion: theme === 'dark' ? 'reduce' : 'no-preference',
    colorScheme: theme,
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(12000);
  const result = { engine, route, width, theme, errors: [], unavailable: [] };
  results.push(result);
  page.on('pageerror', (err) => result.errors.push(err.message));
  const calls = [];
  const pageFixtures = structuredClone(fixtures);
  const actions = [];
  if (extended) {
    result.actions = actions;
    result.consoleErrors = [];
    page.on('console', (msg) => {
      if (
        result.expiredSession &&
        msg.location().url === origin + '/api/resume/overview' &&
        msg.text().includes('401')
      )
        return;
      if (msg.type() === 'error' && !msg.text().includes('net::ERR_FAILED'))
        result.consoleErrors.push(msg.text().slice(0, 200));
    });
    await page.addInitScript(() => {
      window.auditShift = null;
      if (PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
        window.auditShift = 0;
        const observer = new PerformanceObserver((list) => {
          for (const item of list.getEntries())
            if (!item.hadRecentInput) window.auditShift += item.value;
        });
        observer.observe({ type: 'layout-shift', buffered: true });
      }
    });
  }
  await page.addInitScript(
    ({ signed, theme }) => {
      if (signed) localStorage.setItem('auth_token', 'fixture.only.local');
      localStorage.setItem('theme', theme);
    },
    { signed, theme },
  );
  await page.route('**/*', async (request) => {
    const url = new URL(request.request().url());
    if (url.origin !== origin) return request.abort();
    if (url.pathname === '/__audit/axe.min.js') {
      return request.fulfill({ path: path.resolve('node_modules/axe-core/axe.min.js') });
    }
    if (url.pathname.startsWith('/api/')) {
      const key = url.pathname.slice(4);
      calls.push(key);
      if (result.expiredSession && key === '/resume/overview') {
        return request.fulfill({ status: 401, json: { error: 'Expired fixture session' } });
      }
      if (samples && key === '/resume/career-readiness') {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      if (key === '/resume/guest/job/parse-fixture')
        await new Promise((resolve) => setTimeout(resolve, 600));
      if (extended && key === '/auth/profile' && request.request().method() === 'PUT') {
        result.profileUpdates = (result.profileUpdates ?? 0) + 1;
        pageFixtures[key] = { ...pageFixtures[key], ...request.request().postDataJSON() };
      }
      if (
        extended &&
        key === '/resume/notifications/prefs' &&
        request.request().method() === 'PUT'
      ) {
        const patch = request.request().postDataJSON();
        const prefs = pageFixtures[key];
        pageFixtures[key] = { ...prefs, ...patch, events: { ...prefs.events, ...patch.events } };
      }
      const json =
        pageFixtures[key] ?? (key.endsWith('/guest/session') ? { exists: false } : undefined);
      if (!json && !result.unavailable.includes(key)) result.unavailable.push(key);
      return request.fulfill({
        status: json ? 200 : 503,
        json: json ?? { error: 'Fixture unavailable' },
      });
    }
    const file = request.request().isNavigationRequest() ? 'index.html' : url.pathname.slice(1);
    const asset = path.resolve(dist, file);
    if (!asset.startsWith(dist + path.sep)) return request.abort();
    return request.fulfill({ path: asset }).catch(() => request.abort());
  });
  try {
    await page.goto(origin + route);
    if (samples) {
      // Include document startup, authentication and card rendering. The
      // readiness response must still arrive before the refresh control enables.
      await page.getByText('Tracked roles', { exact: true }).waitFor();
      result.trackedRolesMs = Math.round(await page.evaluate(() => performance.now()));
      await page.locator('button[aria-label="Refresh dashboard"]:enabled').waitFor();
      result.refreshEnabledMs = Math.round(await page.evaluate(() => performance.now()));
      result.funnelRequests = calls.filter((key) => key === '/resume/pipeline/funnel').length;
      assert.equal(calls.filter((key) => key === '/resume/career-readiness').length, 1);
      assert.equal(calls.filter((key) => key === '/resume/overview').length, 1);
      await page.getByText('77', { exact: true }).first().waitFor();
      return;
    }
    await page.waitForFunction(() => {
      const text = document.body.innerText.trim();
      return text.length > 12 && !/^Loading (your )?workspace\.\.\.$/.test(text);
    });
    await page.locator('h1,h2').first().waitFor({ state: 'visible' });
    await page.waitForLoadState('networkidle');
    if (extended) {
      result.initialRequests = calls.length;
      result.initialShiftSum = await page.evaluate(() =>
        window.auditShift == null ? null : Number(window.auditShift.toFixed(4)),
      );
    }
    if (full || extended) {
      // Wait for the entrance fade to finish before measuring text contrast.
      await page.waitForFunction(() =>
        [...document.querySelectorAll('main, main *')].every((el) => {
          const opacity = Number(getComputedStyle(el).opacity);
          return (
            opacity === 0 ||
            opacity === 1 ||
            !el
              .getAnimations()
              .some((a) => a.playState === 'running' && a.effect?.getTiming().iterations === 1)
          );
        }),
      );
      await page.addScriptTag({ url: origin + '/__audit/axe.min.js' });
      result.accessibility = await page.evaluate(async () => {
        const audit = await window.axe.run(document, {
          runOnly: {
            type: 'rule',
            values: [
              'button-name',
              'link-name',
              'label',
              'duplicate-id-aria',
              'aria-valid-attr-value',
              'color-contrast',
            ],
          },
        });
        return audit.violations.map((v) => ({ rule: v.id, nodes: v.nodes.map((n) => n.target) }));
      });
    }
    const capture = async (name) =>
      page.screenshot({ path: path.join(output, name + '-' + width + '-' + theme + '.png') });
    result.destination = new URL(page.url()).pathname;
    result.heading = (
      await page
        .locator('h1,h2')
        .first()
        .textContent()
        .catch(() => '')
    )?.slice(0, 80);
    if (!result.heading) result.errors.push('No page heading');
    result.overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (result.overflow > 1) result.errors.push('Horizontal page overflow');
    if (await page.getByText(/Something went wrong/i).count())
      result.errors.push('Error boundary or error copy');
    if (extended) {
      await exercise({ page, route, width, theme, calls, actions, origin, capture, pageFixtures });
    }
    if (full) {
      await capture(route.split('/').pop() || 'landing');
      if (route === '/') {
        assert.equal(await page.locator('input[type=file]').count(), 1);
        if (width < 1024) {
          const menu = page.getByRole('button', { name: 'Open menu' });
          await menu.click();
          await page.keyboard.press('Escape');
          assert.equal(await menu.evaluate((x) => document.activeElement === x), true);
          await menu.click();
        }
        const link = page.getByRole('banner').getByRole('link', { name: 'Features' });
        await link.hover();
        if (width < 768) await link.tap();
        else await link.click();
        await page.waitForFunction(() => {
          const y = document.getElementById('features')?.getBoundingClientRect().top;
          return y > -200 && y < 150;
        });
        await page.locator('#public-nav-menu').waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'features');
        if (theme === 'dark') {
          await page.locator('input[type=file]').setInputFiles({
            name: 'fixture.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.4 synthetic fixture'),
          });
          const region = page.getByRole('region', { name: 'Your top job matches' });
          await region
            .getByText('Fixture designer', { exact: true })
            .filter({ visible: true })
            .first()
            .waitFor();
          assert.equal(calls.filter((x) => x === '/jobs/guest/matches').length, 1);
          await page
            .getByRole('banner')
            .getByText('Features')
            .first()
            .waitFor({ state: 'detached' });
        }
        actions.push('Open Features, check anchor and focus');
        if (theme === 'dark') actions.push('Upload sample, poll and show matches');
      } else if (route.endsWith('/profile')) {
        if (extended && width < 768) {
          const submit = page.getByRole('button', { name: 'Save changes' });
          const clearance = () =>
            submit.evaluate((button) => {
              const bar = document.querySelector('nav.fixed[aria-label="Primary"]');
              const rect = button.getBoundingClientRect();
              return Math.round(bar.getBoundingClientRect().top - rect.bottom);
            });
          result.mobile = { initial: await clearance() };
          await page.setViewportSize({ width, height: 640 });
          await page.getByLabel('Full name').fill('Updated profile');
          await page.locator('#profile-sector').focus();
          await page.keyboard.press('Tab');
          await page.waitForTimeout(500);
          assert(await submit.evaluate((button) => document.activeElement === button));
          result.mobile.focused = await clearance();
          await page.evaluate(() =>
            window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }),
          );
          result.mobile.scrolled = await clearance();
          assert(
            Object.values(result.mobile).every((px) => px >= 6),
            'Save is obstructed by mobile navigation',
          );
          await submit.tap();
          await page.getByText('Profile updated').waitFor();
          assert.equal(result.profileUpdates, 1);
          assert.equal(pageFixtures['/auth/profile'].name, 'Updated profile');
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
          actions.push(
            'Check mobile Save clearance at 900px, tab and tap at 640px, verify one update',
          );
        }
        await page.getByLabel('Full name').fill('Unsaved draft');
        await page.getByRole('tab', { name: 'Job goals' }).click();
        await page.getByLabel('Target role').fill('Test role');
        await capture('goals');
        await page.getByRole('tab', { name: 'Personal' }).click();
        assert.equal(await page.getByLabel('Full name').inputValue(), 'Unsaved draft');
        await page.getByRole('tab', { name: 'Job goals' }).click();
        assert.equal(await page.getByLabel('Target role').inputValue(), 'Test role');
        await page.getByRole('tab', { name: 'Account' }).click();
        await page.locator('#privacy').waitFor();
        actions.push('Preserve personal and goal drafts and reach privacy');
      } else if (route === '/admin') {
        assert(!calls.includes('/admin/users'));
        await page.getByRole('button', { name: 'Tracker', exact: true }).click();
        await page.getByText(/Latest update per account/).waitFor();
        assert.equal(calls.filter((x) => x === '/admin/users').length, 1);
        actions.push('Load tracker only on demand');
        if (extended) await adminChecks(page, calls, pageFixtures, capture, actions);
      } else if (route === '/app/home') {
        const refresh = page.getByRole('button', { name: 'Refresh dashboard' });
        await refresh.click();
        await page.getByText('Dashboard updated').waitFor({ state: 'attached' });
        assert.equal(calls.filter((x) => x === '/resume/overview').length, 2);
        assert(!calls.includes('/resume/pipeline/funnel'));
        actions.push('Refresh independently and verify tailoring link');
        assert.equal(
          await page.getByRole('link', { name: 'Tailor my resume' }).first().getAttribute('href'),
          '/app/resume/tailor',
        );
        if (extended) {
          result.expiredSession = true;
          await refresh.click();
          await page.waitForURL((url) => url.pathname === '/login');
          assert.equal(await page.evaluate(() => localStorage.getItem('auth_token')), null);
          actions.push(
            'Expire an authenticated overview request and verify token removal and login redirect',
          );
        }
      }
    }
  } catch (e) {
    result.errors.push(e.message.slice(0, 300));
    if (extended)
      await page
        .screenshot({
          path: path.join(
            output,
            'failed-' + route.replaceAll('/', '-') + '-' + width + '-' + theme + '.png',
          ),
          timeout: 2000,
        })
        .catch(() => {});
    if (extended)
      result.failureAt = e.stack
        ?.split('\n')
        .find((line) => line.includes('ui-release-'))
        ?.split('/scripts/')
        .at(-1);
  } finally {
    await page.close();
    if (result.errors.length || result.accessibility?.length) console.error(JSON.stringify(result));
  }
}
const priority = ['/', '/app/settings/profile', '/app/home', '/admin'];
try {
  for (let index = 0; index < samples; index++) {
    await inspect('/app/home', 1440, 'light', false);
  }
  for (const width of samples ? [] : widths) {
    for (const theme of ['light', 'dark']) {
      await Promise.all(
        priority
          .filter((route) => !only || only.includes(route))
          .map((route) => inspect(route, width, theme, true)),
      );
    }
  }
  if (!samples && !process.env.UI_PRIORITY_ONLY) {
    for (const width of widths) {
      for (const theme of ['light', 'dark']) {
        const rest = [...routes].filter(
          (r) => !priority.includes(r) && (!only || only.includes(r)),
        );
        while (rest.length)
          await Promise.all(rest.splice(0, 4).map((r) => inspect(r, width, theme, false)));
        console.log(width, theme, 'complete');
      }
    }
  }
} finally {
  await browser.close();
  await writeFile(
    path.join(
      output,
      samples
        ? 'home-timing.json'
        : extended
          ? 'extended.json'
          : process.env.UI_PRIORITY_ONLY
            ? 'priority.json'
            : 'routes.json',
    ),
    JSON.stringify(results, null, 2) + '\n',
  );
}
assert(results.length, 'The selected routes did not match any check');
const failures = results.filter(
  (row) =>
    row.errors.length ||
    row.accessibility?.length ||
    (extended && (row.consoleErrors?.length || row.unavailable.length || !row.actions?.length)),
);
console.log(results.length, 'checks,', failures.length, 'with errors. Evidence in', output);
if (failures.length) process.exitCode = 1;
