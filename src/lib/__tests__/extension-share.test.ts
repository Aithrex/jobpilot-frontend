import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, test, vi } from 'vitest';
import { publicJobLink } from '../../../extension/lib/jobLink.js';

const extension = (name: string) => readFileSync('extension/' + name, 'utf8');
const popupUrl = 'chrome-extension://test/popup.html';

test.each([
  'https://mail.example.org/inbox/123456', 'https://bank.example.org/statement?id=123456',
  'https://aspirely.me/jobs/123456', 'https://example.org/jobs/123456/confirmation',
  'https://careers.example.org/jobs/123456?token=secret', 'https://example.org/jobs?jid=123&jid=234',
])('refuses private or ambiguous pages %s', url => expect(publicJobLink(url)).toBe(''));

test('popup previews a cleaned job link and requires an explicit click', async () => {
  const url = 'https://careers.example.org/jobs/123456';
  const sendMessage = vi.fn((msg, reply) => reply(msg.type === 'GET_STATUS'
    ? { hasToken: true } : { ok: true, data: { status: 'already_listed' } }));
  const query = vi.fn(async () => [{ url: url + '?utm_source=social#apply' }]);
  vi.stubGlobal('chrome', {
    tabs: { query }, runtime: { sendMessage }, storage: { local: { get: async () => ({}) } },
  });
  document.body.innerHTML = extension('popup.html').split('<body>')[1].split('</body>')[0];
  try {
    await import('../../../extension/popup.js');
    const button = document.querySelector<HTMLButtonElement>('#share')!;
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    expect(query).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(document.querySelector('#share-link')?.textContent).toBe(url);
    expect(sendMessage.mock.calls.map(([msg]) => msg.type)).toEqual(['GET_STATUS']);
    button.click();
    button.click();
    await vi.waitFor(() => expect(document.querySelector('#share-status')?.textContent).toContain('Already listed'));
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[1][0]).toEqual({ type: 'SHARE_JOB', url });
  } finally {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  }
});

test('popup submits only a confirmed URL and checks its own async job', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce({ ok: true, status: 202, json: async () => ({ job_id: '123' }) })
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ status: 'completed', result: { status: 'added' } }) });
  const addListener = vi.fn();
  const chrome = {
    runtime: { getURL: () => popupUrl, onMessage: { addListener } },
    storage: { local: { get: async () => ({ jp_token: 'login' }) } },
  };
  runInNewContext(extension('background.js'), {
    chrome, fetch, JOBPILOT_CONFIG: { API_BASE: 'https://aspirely.me/api' }, importScripts: vi.fn(),
    setTimeout: (fn: () => void) => fn(), URL,
  });
  const send = (url: string) => new Promise(resolve => addListener.mock.calls[0][0](
    { type: 'SHARE_JOB', url: 'https://example.org/jobs/123', notes: 'irrelevant' }, { url }, resolve));
  await send('https://example.org/jobs/123');
  expect(fetch).not.toHaveBeenCalled();
  expect(await send(popupUrl)).toMatchObject({ ok: true, data: { status: 'added' } });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0][0]).toBe('https://aspirely.me/api/jobs/share');
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ url: 'https://example.org/jobs/123' });
  expect(fetch.mock.calls[1][0]).toBe('https://aspirely.me/api/resume/job/123');
});
