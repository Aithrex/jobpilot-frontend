import assert from 'node:assert/strict';

// Keep the expected destinations explicit. An unintended redirect to login
// would otherwise satisfy a generic heading and navigation check.
const redirects = new Map(
  [
    ['/', ['/start', '/welcome']],
    ['/app/home', ['/app', '/home', '/next/home', '/resume-parser']],
    ['/app/apply/tracker', ['/app/apply', '/app/apply/auto-apply', '/app/apply/inbox']],
    ['/app/grow/learning', ['/app/grow', '/app/grow/interview', '/app/grow/copilot']],
    ['/app/jobs/for-you', ['/app/jobs', '/app/jobs/portals']],
    ['/app/resume/tailor', ['/app/resume']],
    ['/app/resume/library', ['/app/resume/six-seconds', '/app/resume/voice']],
    ['/app/settings/profile', ['/app/settings', '/app/settings/employer-types']],
    ['/app/settings/integrations', ['/app/settings/autonomy']],
  ].flatMap(([target, paths]) => paths.map((path) => [path, target])),
);

export function assertDestination(route, destination) {
  assert.equal(destination, redirects.get(route) ?? route, 'Unexpected destination for ' + route);
}

// All requests are intercepted by ui-release-smoke.mjs, including mutations.
// Exercise the controls through their accessible names, and assert outcomes.
export async function exercise({
  page,
  route,
  width,
  theme,
  calls,
  actions,
  origin,
  capture,
  pageFixtures,
}) {
  page.setDefaultTimeout(8500);
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const link = (name) => page.getByRole('link', { name, exact: true });
  const count = (path) => calls.filter((k) => k === path).length;
  const at = async (path) => {
    await page.waitForURL((url) => url.pathname === path);
    await page.waitForLoadState('networkidle');
  };
  const clickLink = async (locator, path) => {
    await locator.hover();
    await locator.click();
    await at(path);
    actions.push('Follow link to ' + path);
  };
  const current = new URL(page.url()).pathname;
  assertDestination(route, current);
  if (current !== route) {
    actions.push('Redirect to ' + current);
    return;
  }
  const press = async (control) => {
    await control.focus();
    await page.keyboard.press('Enter');
  };
  switch (route) {
    case '/login':
    case '/register': {
      if (route === '/register') pageFixtures['/auth/check-email'] = { exists: false, methods: [] };
      await page.locator('input[type=email]').fill('river@example.test');
      await press(button('Continue'));
      if (route === '/register') {
        await button('Add a password').click();
        await page.locator('#auth-new-password').fill('Sample-user-2037!');
        await button('Skip the password').click();
        assert.equal(await page.locator('#auth-new-password').count(), 0);
        actions.push('Choose optional password and return to code sign up');
      } else {
        pageFixtures['/auth/profile'].onboarded = false;
        pageFixtures['/resume/overview'].applications = { total: 0, by_status: {} };
        await page.locator('input[type=password]').fill('Sample-user-2037!');
        await button('Sign in').click();
        await at('/app/home');
        assert.equal(count('/auth/login'), 1);
        actions.push('Sign in with fixture account and enter Home');
        const setup = page.getByRole('dialog');
        const background = await setup.evaluate((el) => getComputedStyle(el).backgroundColor);
        assert.match(background, /^rgb\(/, 'Solid onboarding dialogs must hide the page beneath them');
        await setup.getByRole('button', { name: /begin/i }).click();
        await setup.getByRole('button', { name: /Skip for now, I/ }).click();
        await setup.getByRole('button', { name: 'Skip for now', exact: true }).click();
        // The outgoing step keeps its own Skip button until its exit animation finishes.
        await setup.getByRole('button', { name: 'Finish', exact: true }).waitFor();
        await capture('onboarding-profile');
        await setup.getByRole('button', { name: 'Skip for now', exact: true }).click();
        await setup.waitFor({ state: 'hidden' });
        await button('Continue workspace setup').click();
        await setup.waitFor();
        await page.waitForFunction(
          () => document.activeElement?.closest('[role="dialog"]') != null,
        );
        await page.keyboard.press('Escape');
        await setup.waitFor({ state: 'hidden' });
        await button('Continue workspace setup').waitFor();
        actions.push('Skip resume, LinkedIn and profile, reopen setup and dismiss with Escape');
      }
      break;
    }
    case '/reset-password':
      await page.goto(origin + '/reset-password?token=synthetic');
      await page.locator('input[type=password]').first().fill('Sample-user-2037!');
      await page.locator('input[type=password]').last().fill('Sample-user-2037!');
      await page.locator('button[type=submit]').click();
      await button('Continue to sign in').waitFor();
      assert.equal(count('/auth/reset-password'), 1);
      actions.push('Reset fixture password and reach confirmation');
      break;
    case '/oauth/callback':
      await page.goto(origin + '/oauth/callback#token=fixture.only.local');
      await page.reload();
      await at('/app/home');
      assert.equal(new URL(page.url()).hash, '');
      actions.push('Finish simulated provider sign in and remove token fragment');
      break;
    case '/oauth/gmail/callback':
      await page.evaluate(() => localStorage.setItem('auth_token', 'fixture.only.local'));
      await page.goto(origin + '/oauth/gmail/callback?code=sample&state=local');
      await at('/app/apply/tracker');
      assert.equal(count('/resume/gmail/callback'), 1);
      actions.push('Finish simulated mailbox callback once and reach tracker');
      break;
    case '/pricing':
      await clickLink(link('Create free account').first(), '/register');
      break;
    case '/privacy':
    case '/terms': {
      const id = route === '/privacy' ? 'cookies' : 'acceptable-use';
      await press(page.locator('main a[href="#' + id + '"]').first());
      await page.waitForFunction(
        (id) => document.getElementById(id)?.getBoundingClientRect().top < 220,
        id,
      );
      assert.equal(new URL(page.url()).hash, '#' + id);
      actions.push('Navigate by keyboard from contents to section');
      break;
    }
    case '/trust':
      await clickLink(link('How AI is used').first(), '/privacy');
      await page.waitForFunction(() => document.activeElement?.id === 'ai-processing');
      assert((await page.locator('#ai-processing').boundingBox()).y < 220);
      actions.push('Focus and reveal privacy section');
      await page.goBack();
      await at('/trust');
      await page.goForward();
      await at('/privacy');
      await page.waitForFunction(() => document.activeElement?.id === 'ai-processing');
      actions.push('Back and forward to privacy section');
      break;
    case '/privacy/choices':
      await clickLink(link('Sign in to manage your choices'), '/login');
      break;
    case '/accessibility':
      await clickLink(page.locator('main a[href="/trust"]').first(), '/trust');
      await page.waitForFunction(() => window.scrollY === 0);
      actions.push('Open new page at top');
      break;
    case '/licenses':
      await page.getByPlaceholder(/react or MIT/).fill('react');
      await press(page.locator('summary').filter({ hasText: /react/i }).first());
      await page.locator('details[open]').first().waitFor();
      actions.push('Filter packages and expand notice with keyboard');
      break;
    case '/missing-page':
      await clickLink(link('Return home'), '/');
      break;
    case '/applypilot/privacy':
      await page.keyboard.press('End');
      await page.waitForFunction(() => window.scrollY > 0);
      await page.locator('main a[href^="mailto:"]').first().focus();
      actions.push('Scroll and focus email link without sending');
      break;
    case '/unsubscribe':
      await clickLink(page.locator('main a[href*="profile"]').first(), '/login');
      assert(!calls.includes('/auth/email/unsubscribe'));
      break;
    case '/app/apply/tracker':
      assert.equal(count('/resume/gmail/status'), 1);
      await clickLink(link('Tailor a resume').first(), '/app/resume/tailor');
      await page.goBack();
      await at(route);
      actions.push('Back to tracker');
      break;
    case '/app/apply/pipeline':
      await Promise.all([
        ...['funnel', 'ghosts', 'cohort'].map((key) =>
          page.waitForResponse(
            (r) => new URL(r.url()).pathname === '/api/resume/pipeline/' + key && r.ok(),
          ),
        ),
        button('Refresh').click(),
      ]);
      for (const key of ['funnel', 'ghosts', 'cohort'])
        assert.equal(count('/resume/pipeline/' + key), 2);
      actions.push('Refresh all three panels once');
      break;
    case '/app/grow/learning':
      await page.getByLabel('Preview role').click();
      await page.getByRole('option', { name: 'Design' }).click();
      await button('My profile').click();
      await button('My profile').waitFor({ state: 'hidden' });
      actions.push('Select and reset a preview role');
      break;
    case '/app/grow/network':
      await clickLink(page.locator('main a[href="/app/grow/events"]').first(), '/app/grow/events');
      break;
    case '/app/grow/events':
      await button('Webinars').click();
      assert.equal(await button('Webinars').getAttribute('aria-pressed'), 'true');
      await button('All').click();
      assert.equal(await button('All').getAttribute('aria-pressed'), 'true');
      actions.push('Filter the event list and clear');
      break;
    case '/app/resume/tailor':
      await clickLink(
        page.locator('main a[href="/app/resume/library"]').first(),
        '/app/resume/library',
      );
      break;
    case '/app/resume/batch':
      await button('Add job description').click();
      await page.getByLabel('Job description 2', { exact: true }).fill('Design a new product');
      assert.equal(await page.getByLabel('Job description 1', { exact: true }).inputValue(), '');
      actions.push('Add a second independent job description');
      break;
    case '/app/resume/library': {
      const picker = page.waitForEvent('filechooser');
      await button('Choose a file').click();
      assert.equal((await picker).isMultiple(), false);
      actions.push('Open native file chooser');
      break;
    }
    case '/app/resume/tailored':
      await button('More filters').click();
      await page.getByPlaceholder('Any company').fill('Example studio');
      await button('Fewer filters').click();
      await button('More filters').click();
      assert.equal(await page.getByPlaceholder('Any company').inputValue(), 'Example studio');
      actions.push('Retain search when advanced filters collapse');
      break;
    case '/app/settings/notifications': {
      const master = page.getByLabel('Allow scheduled alerts');
      await master.click();
      await page.getByText(/Scheduled alerts are off/).waitFor();
      assert.equal(await page.locator('#daily_digest').isDisabled(), true);
      assert.equal(await page.getByLabel('Interview reminders').isEnabled(), true);
      await master.click();
      await page.getByText(/Turning on an alert/).waitFor();
      await page.locator('#qh-end').fill('08:00');
      await Promise.all([
        page.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api/resume/notifications/prefs' && r.ok(),
        ),
        button('Save hours').click(),
      ]);
      assert.equal(pageFixtures['/resume/notifications/prefs'].quiet_hours.end, '08:00');
      assert.equal(count('/resume/notifications/prefs'), 4);
      await capture('notifications');
      actions.push('Toggle scheduled alerts twice and save quiet hours');
      break;
    }
    case '/app/settings/beta':
      await page.locator('textarea').first().fill('Sample role');
      assert.equal(await page.locator('textarea').first().inputValue(), 'Sample role');
      actions.push('Edit draft without requesting generation');
      break;
    case '/app/settings/mailbox': {
      const before = count('/resume/mailbox');
      await Promise.all([
        page.waitForResponse((r) => new URL(r.url()).pathname === '/api/resume/mailbox' && r.ok()),
        button('Check again').click(),
      ]);
      await page.waitForLoadState('networkidle');
      assert.equal(count('/resume/mailbox'), before + 1);
      actions.push('Recheck mailbox status');
      break;
    }
    case '/app/settings/mailbox/verify-forward':
      await clickLink(link('Go to mailbox settings'), '/app/settings/mailbox');
      break;
    case '/app/settings/employer-logins':
      await page.getByText('No employer logins yet').waitFor();
      await clickLink(link('Browse jobs'), '/app/jobs/for-you');
      break;
    case '/app/settings/visa':
      await page.locator('input[type=number]').first().fill('2028');
      assert.equal(await page.locator('input[type=number]').first().inputValue(), '2028');
      actions.push('Edit year without saving sensitive information');
      break;
    case '/app/settings/integrations':
      await button('Connect Gmail').hover();
      await button('Connect Gmail').focus();
      assert.equal(
        await button('Connect Gmail').evaluate((el) => el === document.activeElement),
        true,
      );
      actions.push('Hover and focus connection control without external OAuth');
      break;
    case '/app/settings/billing':
      assert.equal(await button('Current plan').isDisabled(), true);
      await button('Get Premium').focus();
      assert.equal(
        await button('Get Premium').evaluate((el) => el === document.activeElement),
        true,
      );
      actions.push('Verify plan state and focus upgrade action without checkout');
      break;
    case '/app/jobs/for-you':
    case '/app/jobs/saved':
    case '/app/jobs/applied': {
      const target = route.endsWith('saved') ? '/app/jobs/applied' : '/app/jobs/saved';
      await clickLink(page.locator('main a[href="' + target + '"]').first(), target);
      break;
    }
    case '/app/home':
      if (width < 1024) {
        const more = button('More destinations');
        await more.focus();
        await more.click();
        await page.getByRole('dialog').waitFor();
        await page.waitForFunction(
          () => document.activeElement?.closest('[role="dialog"]') != null,
        );
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        actions.push('Open and dismiss mobile navigation');
      }
      await page.keyboard.press('Control+k');
      await page.getByRole('dialog').getByRole('combobox').fill('sponsorship');
      await page.getByRole('option').filter({ hasText: 'Visa Timeline' }).waitFor();
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      actions.push('Find Visa Timeline by keyword and dismiss palette');
      break;
  }
}

export async function adminChecks(page, calls, pageFixtures, capture, actions) {
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  await button('Sign-ins').click();
  await page.getByRole('list', { name: 'Latest sign-ins' }).getByRole('button').first().click();
  await button('Parsed resume').click();
  await page.getByText('No parsed resume', { exact: true }).waitFor();
  await button('Recent records').click();
  await page.getByText('No recent records', { exact: true }).waitFor();
  await button('Files').click();
  await page
    .getByText(/Base uploads/)
    .first()
    .waitFor();
  await page
    .locator('button')
    .filter({ hasText: /^\s*Users\s*$/ })
    .filter({ visible: true })
    .last()
    .click();
  const search = page.getByPlaceholder('Search by name, email, or role...');
  await search.fill('River');
  await page.getByText('1 shown', { exact: true }).waitFor();
  const stage = page.getByLabel('Application stage');
  await stage.focus();
  await stage.selectOption('offer');
  assert.equal(await stage.inputValue(), 'offer');
  await page.getByText('No users match these filters').waitFor();
  await stage.selectOption('rejected');
  assert.equal(await stage.inputValue(), 'rejected');
  await page.getByText('1 shown', { exact: true }).waitFor();
  await capture('directory');
  actions.push('Inspect recent sign in, resume, files, records and stage filters');
  await button('Quotas').click();
  await page
    .getByText(/Daily tailor quotas/)
    .first()
    .waitFor();
  const save = button('Save');
  const box = await save.boundingBox();
  assert(box && box.x >= 0 && box.x + box.width <= page.viewportSize().width);
  await capture('quotas');
  await button('Refresh quotas').click();
  await page.waitForLoadState('networkidle');
  await button('Feedback').click();
  await button('Resolved').click();
  assert.equal(await button('Resolved').getAttribute('aria-pressed'), 'true');
  await button('Refresh feedback').click();
  await page.waitForLoadState('networkidle');
  await button('Gmail access').click();
  await page.getByText('Gmail in production').waitFor();
  await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === '/api/admin/gmail-access' && r.ok()),
    button('Refresh Gmail access').click(),
  ]);
  await page.waitForLoadState('networkidle');
  assert.equal(calls.filter((k) => k === '/admin/gmail-access').length, 2);
  actions.push('Refresh quotas, filtered feedback and Gmail access');
  const before = calls.filter((k) => k.startsWith('/admin/')).length;
  pageFixtures['/auth/profile'].is_admin = false;
  await page.reload();
  await page.getByText(/not authorized to access/).waitFor();
  assert.equal(calls.filter((k) => k.startsWith('/admin/')).length, before);
  actions.push('Deny non-admin and prevent admin API requests');
}
