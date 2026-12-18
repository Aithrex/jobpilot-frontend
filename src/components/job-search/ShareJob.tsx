import { useEffect, useId, useRef, useState } from 'react';
import { CheckCircle2, Clock3, Link2, Loader2, Share2 } from 'lucide-react';
import { apiService } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { publicJobLink, shareMessages, type JobShareResult } from '../../../extension/lib/jobLink.js';

export function ShareJob({ initialUrl }: { initialUrl?: string }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<JobShareResult['status'] | null>(null);
  const request = useRef<AbortController | null>(null);
  const id = useId();
  const link = publicJobLink(url);
  const isPrivate = !!url.trim() && !link;
  const waiting = result === 'pending' || result === 'checking';
  const complete = waiting || result === 'added' || result === 'already_listed';
  const Icon = waiting ? Clock3 : CheckCircle2;
  useEffect(() => () => request.current?.abort(), []);

  function changeOpen(next: boolean) {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setError('');
    setResult(null);
    setUrl(next ? publicJobLink(initialUrl ?? '') : '');
    setOpen(next);
  }

  async function share() {
    if (!link || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const response = await apiService.shareJob(link, controller.signal);
      if (controller.signal.aborted) return;
      const status = response.data?.status;
      if (status === 'unsupported' || status === 'unavailable') setError(shareMessages[status]);
      else if (status && shareMessages[status]) setResult(status);
      else setError(response.error || 'Could not confirm this posting. Please try again.');
    } catch {
      if (!controller.signal.aborted) setError('Could not reach Aspirely. Please try again.');
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="min-h-10 shrink-0 gap-2">
          <Share2 className="size-4" aria-hidden />
          {initialUrl === undefined ? 'Share a job' : 'Share this job'}
        </Button>
      </DialogTrigger>
      <DialogContent solid className="w-[calc(100%-2rem)] max-w-md rounded-xl">
        <DialogHeader>
          <DialogTitle>Share a job with Aspirely</DialogTitle>
          <DialogDescription>
            We check the employer's listing before adding it to Jobs. Your name, resume and application stay private.
          </DialogDescription>
        </DialogHeader>
        {complete && result ? (
          <>
            <p role="status" className="flex items-start gap-3 rounded-lg bg-muted p-4 text-sm">
              <Icon aria-hidden className="size-5 shrink-0 text-primary" />
              {shareMessages[result]}
            </p>
            <DialogFooter><Button onClick={() => changeOpen(false)}>Done</Button></DialogFooter>
          </>
        ) : (
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void share(); }}>
            <div className="space-y-2">
              <label htmlFor={id} className="text-sm font-medium">Public job link</label>
              <div className="relative">
                <Link2 aria-hidden className="absolute left-3 top-3 size-4 text-muted-foreground" />
                <Input id={id} className="pl-9" type="url" autoComplete="off" required maxLength={2000}
                  placeholder="https://careers.example.com/jobs/12345" value={url} disabled={busy}
                  aria-invalid={isPrivate || !!error} aria-describedby={id + '-help'}
                  onChange={(event) => { setUrl(event.target.value); setError(''); }}
                />
              </div>
              <p id={id + '-help'} role={error ? 'alert' : undefined}
                className={isPrivate || error ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
                {error || (isPrivate ? 'Use the public HTTPS job posting, without personal or sign-in details.'
                  : 'Paste the link from the employer website. Avoid forms and confirmation pages.')}
              </p>
              {link && link !== url && <p className="break-all text-xs text-muted-foreground">Only this link will be sent<br />{link}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => changeOpen(false)}>{busy ? 'Close' : 'Cancel'}</Button>
              <Button type="submit" disabled={busy || !link} className="gap-2">
                {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {busy ? 'Checking posting...' : 'Share with Aspirely'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
