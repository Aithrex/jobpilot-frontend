/**
 * The owner's side of Gmail early access.
 *
 * While Google's consent screen is in Testing, only addresses on Google's
 * test-user list can connect, and only the owner can add one, by hand, in
 * Google Cloud. This panel is the queue for that chore: who asked, the address
 * to add, and a button to record that it has been added. Recording it is what
 * lets the person press Connect, and sends them an email saying so.
 */
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import { apiService } from '@/lib/api';
import { notifyError } from '@/lib/notify';
import type { GmailAccessOverview, GmailAccessRow, GmailTesterPreview } from '@/types/gmail';

const BTN =
  'rounded-lg border border-border px-2.5 py-1.5 text-label font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50';
const PRIMARY =
  'rounded-lg bg-primary px-3 py-1.5 text-label font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50';

function when(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
}

/** Keep both lists in memory only. Nothing is approved or sent on preview or copy. */
function TesterPreview() {
  const [existing, setExisting] = useState('');
  const [used, setUsed] = useState('');
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState<GmailTesterPreview | null>(null);
  const [error, setError] = useState('');
  const ready = used !== '' && (Number(used) === 0 || !!existing.trim());

  function reset() {
    setError('');
    setPreview(null);
  }

  async function compare(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || pending) return;
    setPending(true);
    reset();
    try {
      const resp = await apiService.previewAdminGmailTesters({ existing, used: Number(used) });
      if (resp.data) setPreview(resp.data);
      else setError(resp.status === 400
        ? 'Check the addresses and quota used. Paste only emails separated by commas or new lines.'
        : 'Could not compare testers. Refresh the page and try again.');
    } finally {
      setPending(false);
    }
  }

  async function copyBatch(addresses: string[]) {
    try {
      await navigator.clipboard.writeText(addresses.join(','));
      toast.success('Copied for Google Cloud. No accounts changed.');
    } catch {
      setError('Could not use the clipboard. Select the addresses and copy them manually.');
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h3 className="text-body font-semibold text-foreground">Compare registered users</h3>
      <p className="text-body-sm text-muted-foreground">
        Open Google Auth Platform → Audience → Test users for the Gmail client.
        Paste the current list and enter the quota used. Use 0 for an empty list.
      </p>
      <form onSubmit={compare} autoComplete="off">
        <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-[1fr_12rem]">
          <label className="text-label font-medium">
            Current Google testers
            <textarea
              className="mt-1 block w-full rounded-lg border border-input bg-background p-2 font-normal"
              rows={3}
              maxLength={32000}
              spellCheck={false}
              placeholder="One email per line or separated by commas"
              value={existing}
              onChange={(event) => { reset(); setExisting(event.target.value); }}
            />
          </label>
          <label className="text-label font-medium">
            Quota used in Google Cloud
            <input
              type="number" required min={0} max={100} step={1}
              className="mt-1 block h-10 w-full rounded-lg border border-input bg-background px-2"
              value={used}
              onChange={(event) => { reset(); setUsed(event.target.value); }}
            />
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button type="submit" className={PRIMARY} disabled={!ready || pending}>
              {pending ? 'Comparing…' : 'Preview additions'}
            </button>
            <button type="button" className={BTN} onClick={() => { reset(); setExisting(''); setUsed(''); }}>
              Clear
            </button>
          </div>
        </fieldset>
      </form>
      <p className="text-label text-muted-foreground">
        Verified Gmail or Google sign-in addresses only. Requests come first. Previewing sends no email and saves no list.
      </p>
      {error && <p role="alert" className="text-label text-destructive">{error}</p>}
      {preview && (
        <div className="space-y-2 border-t border-border pt-3 text-body-sm">
          <p role="status" className="font-medium">
            {preview.known_or_consumed >= preview.limit ? 'No places left. ' : ''}
            {preview.addresses.length} ready · {preview.deferred} over quota · {preview.custom_domains_held} other domains · {preview.alternate_requests_held} alternate addresses
          </p>
          {preview.addresses.length > 0 && (
            <>
              <ul aria-label="New testers" className="max-h-48 overflow-y-auto break-all rounded-lg bg-muted/60 p-3">
                {preview.addresses.map((address) => <li key={address}>{address}</li>)}
              </ul>
              <button type="button" className={BTN} onClick={() => void copyBatch(preview.addresses)}>
                Copy {preview.addresses.length} {preview.addresses.length === 1 ? 'address' : 'addresses'}
              </button>
              <p className="text-label text-muted-foreground">
                Add these in Google Cloud first. Only mark confirmed requests as added below to email those users.
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export function GmailAccessPanel() {
  const [overview, setOverview] = useState<GmailAccessOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [early, setEarly] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const resp = await apiService.getAdminGmailAccess();
    setLoading(false);
    if (resp.error || !resp.data) {
      notifyError("Couldn't load Gmail access", resp.error);
      return;
    }
    setOverview(resp.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const approve = async (target: { user_email?: string; google_email?: string }, key: string) => {
    setBusy(key);
    const resp = await apiService.approveAdminGmailAccess(target);
    setBusy(null);
    if (resp.error || !resp.data) {
      notifyError("Couldn't record that address", resp.error);
      return;
    }
    setOverview(resp.data);
    toast.success(resp.data.notified ? 'Recorded. The person has been emailed.' : 'Recorded.');
  };

  const remove = async (row: GmailAccessRow) => {
    const key = row.user_email || row.google_email || '';
    setBusy(key);
    const resp = await apiService.removeAdminGmailAccess(
      row.user_email ? { user_email: row.user_email } : { google_email: row.google_email || '' },
    );
    setBusy(null);
    if (resp.error || !resp.data) {
      notifyError("Couldn't remove that entry", resp.error);
      return;
    }
    setOverview(resp.data);
  };

  const copy = (text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => toast.success('Address copied'))
      .catch(() => notifyError("Couldn't copy the address"));
  };

  if (loading && !overview) {
    return <p className="text-body-sm text-muted-foreground">Loading Gmail access...</p>;
  }
  if (!overview) {
    return (
      <p className="text-body-sm text-muted-foreground">
        Gmail access could not be loaded.{' '}
        <button
          type="button"
          className="font-medium text-primary underline"
          onClick={() => void load()}
        >
          Try again
        </button>
      </p>
    );
  }

  if (overview.consent_mode !== 'testing') {
    const health = overview.connections;
    return (
      <section className="space-y-4">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold text-foreground">Gmail in production</h3>
            <button type="button" disabled={loading} onClick={load}
              className="min-h-10 text-sm font-medium text-primary hover:underline disabled:opacity-60">
              {loading ? 'Refreshing...' : 'Refresh Gmail access'}
            </button>
          </div>
          <p className="mt-1 text-body-sm text-muted-foreground">
            {overview.connect_is_offered === false
              ? 'New connections are disabled. Check the Gmail OAuth settings.'
              : 'Users connect directly through Google.'}
            {overview.auto_sync?.enabled
              ? ` Automatic checks every ${overview.auto_sync.interval_hours}h.`
              : overview.auto_sync ? ' Automatic checks are off.' : ''}
          </p>
        </div>
        {health ? (
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ['Connected mailboxes', health.total],
              ['Need reconnect', health.needs_reconnect],
              ['No completed scan', health.never_finished_a_scan],
              ['Scan unfinished', health.scan_unfinished],
            ].map(([label, count]) => (
              <div key={label} className="rounded-xl border border-border bg-card p-4">
                <dt className="text-label text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-xl font-semibold tabular-nums">{count}</dd>
              </div>
            ))}
          </dl>
        ) : <p className="text-body-sm text-muted-foreground">Connection counts unavailable.</p>}
        <p className="text-body-sm text-muted-foreground">
          For Google access blocks, check the Gmail client's OAuth user limit and the verification status of gmail.readonly in Google Auth Platform.
        </p>
      </section>
    );
  }

  const left = Math.max(0, overview.limit - overview.used);
  const open = overview.gate === 'open';

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-border bg-card p-4">
        <p className="text-body font-semibold text-foreground">
          {overview.used} testers known to Aspirely · {overview.limit} limit
        </p>
        <p className="mt-1 text-body-sm text-muted-foreground">
          {open
            ? 'Gmail connect is open to everyone, so nobody has to ask. This list is kept for the record.'
            : 'Check the actual quota in Google Cloud. Aspirely only counts recorded approvals and connected mailboxes.'}
        </p>
      </section>

      <TesterPreview key={JSON.stringify([overview.used, overview.pending.length])} />

      <section>
        <h3 className="text-body font-semibold text-foreground">
          Waiting · {overview.pending.length}
        </h3>
        {overview.pending.length > 0 && (
          <p className="mt-1 text-body-sm text-muted-foreground">
            Add each address in Google Cloud before you mark it as added. This emails the requester.
          </p>
        )}
        {overview.pending.length === 0 ? (
          <p className="mt-2 text-body-sm text-muted-foreground">Nobody is waiting.</p>
        ) : (
          <ul className="mt-2 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {overview.pending.map((row) => {
              const key = row.user_email || row.google_email || '';
              return (
                <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="break-all text-body font-medium text-foreground">
                      {row.google_email}
                    </p>
                    <p className="break-all text-body-sm text-muted-foreground">
                      Account {row.user_email}
                      {when(row.requested_at) ? ` · asked ${when(row.requested_at)}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={BTN}
                      onClick={() => copy(row.google_email || '')}
                    >
                      Copy address
                    </button>
                    <button
                      type="button"
                      className={PRIMARY}
                      disabled={busy === key || left === 0 || !row.google_email}
                      title={
                        left === 0
                          ? 'All places are used. Google will not accept another address.'
                          : 'Press this after adding the address at Google'
                      }
                      onClick={() => void approve({
                        user_email: row.user_email || undefined,
                        google_email: row.google_email || undefined,
                      }, key)}
                    >
                      {busy === key ? 'Saving...' : 'Mark as added'}
                    </button>
                    <button
                      type="button"
                      className={BTN}
                      disabled={busy === key}
                      onClick={() => void remove(row)}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h3 className="text-body font-semibold text-foreground">
          Record an address you already added
        </h3>
        <p className="mt-1 text-body-sm text-muted-foreground">
          For someone who is on Google's list but has not asked here. They are let straight through.
        </p>
        <form
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const address = early.trim();
            if (!address) return;
            void approve({ google_email: address }, address).then(() => setEarly(''));
          }}
        >
          <input
            type="email"
            required
            value={early}
            onChange={(event) => setEarly(event.target.value)}
            aria-label="Google address already added"
            placeholder="name@gmail.com"
            className="h-9 min-w-0 flex-1 basis-56 rounded-lg border border-input bg-background px-3 text-body text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-xs"
          />
          <button type="submit" className={BTN} disabled={!early.trim() || busy === early.trim()}>
            Record address
          </button>
        </form>
      </section>

      <section>
        <h3 className="text-body font-semibold text-foreground">
          Added · {overview.approved.length}
        </h3>
        {overview.approved.length === 0 ? (
          <p className="mt-2 text-body-sm text-muted-foreground">
            No address has been recorded yet.
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {overview.approved.map((row) => (
              <li
                key={`${row.user_email}|${row.google_email}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5"
              >
                <div className="min-w-0 flex-1 basis-64">
                  <p className="break-all text-body text-foreground">{row.google_email}</p>
                  <p className="break-all text-body-sm text-muted-foreground">
                    {row.user_email ? `Account ${row.user_email}` : 'Nobody has claimed it yet'}
                    {row.connected ? ' · Gmail connected' : ' · not connected yet'}
                  </p>
                </div>
                <button
                  type="button"
                  className={BTN}
                  disabled={busy === (row.user_email || row.google_email)}
                  title="Take this entry off the list here. It stays on Google's list until you remove it there."
                  onClick={() => void remove(row)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        {overview.connected_without_a_record.length > 0 && (
          <p className="mt-3 text-body-sm text-muted-foreground">
            Connected before this list existed, and counted above:{' '}
            {overview.connected_without_a_record.join(', ')}.
          </p>
        )}
      </section>
    </div>
  );
}
