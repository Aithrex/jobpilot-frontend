import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CalendarDays, Moon, AlertCircle, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiService } from '@/lib/api';
import { notifyError } from '@/lib/notify';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { validPrefs, type NotificationPrefs, type NotificationQuietHours } from '@/types/notifications';

// Only opt in to known events. The service treats turning one on as renewed
// consent to its email list, so an unrelated edit must NEVER send that event.
const groups = [
  {
    title: 'Scheduled alerts',
    icon: Bell,
    scheduled: true,
    events: {
      daily_digest: 'Morning job digest',
      evening_summary: 'Evening summary',
      match_alert: 'Strong job matches',
      saved_search_digest: 'Daily saved search alerts',
      application_nudge: 'Follow up reminders',
      visa_cliff: 'Visa and OPT deadline alerts',
    },
  },
  {
    title: 'Application updates',
    icon: CalendarDays,
    scheduled: false,
    events: {
      interview_reminder: 'Interview reminders',
      application_wall: 'Applications that need your attention',
    },
  },
];

const card = 'space-y-4 rounded-2xl border border-border bg-card p-5 shadow-soft';
const row = 'flex min-h-11 items-center justify-between gap-4';

export default function NotificationsTab() {
  const [prefs, setPrefs] = useState<NotificationPrefs>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setError('');
    const result = await apiService.getNotificationPrefs();
    if (id !== request.current) return;
    if (validPrefs(result.data)) setPrefs(result.data);
    else setError(result.error || 'Notification preferences are unavailable.');
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
    return () => { request.current++; };
  }, [load]);

  // One write at a time. Keep the previous values until a valid echo arrives.
  const save = async (patch: Partial<NotificationPrefs>) => {
    if (saving) return;
    setSaving(true);
    setSaved(false);
    const id = ++request.current;
    const result = await apiService.updateNotificationPrefs(patch);
    if (id !== request.current) return;
    setSaving(false);
    if (!validPrefs(result.data)) {
      notifyError("Couldn't save preferences", result.error || 'Please try again.');
      return;
    }
    setPrefs(result.data);
    setSaved(true);
  };

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-48 rounded-2xl" />
      </div>
    );
  }
  if (!prefs) {
    return (
      <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <div className="flex-1">{error}</div>
        <Button variant="outline" size="sm" onClick={load}>Retry</Button>
      </div>
    );
  }

  const hours = prefs.quiet_hours;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-h2 text-foreground">Notifications</h2>
        <span role="status" className="flex items-center gap-1 text-sm text-muted-foreground">
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {saving ? 'Saving changes' : saved ? 'Changes saved' : ''}
        </span>
      </div>
      <section className={card}>
        <div className={row}>
          <Label htmlFor="scheduled-alerts" className="font-semibold">Allow scheduled alerts</Label>
          <Switch id="scheduled-alerts" disabled={saving} checked={!prefs.unsubscribed}
            onCheckedChange={enabled => save({ unsubscribed: !enabled })} />
        </div>
        <p className="text-sm text-muted-foreground">
          {prefs.unsubscribed ? 'Scheduled alerts are off. Your choices are saved.' : 'Turning on an alert also subscribes you to its email list.'}
          {' '}Interview reminders and application updates have separate controls.
        </p>
        <Link className="inline-block text-sm font-medium text-primary underline underline-offset-4"
          to="/app/settings/profile#privacy">Manage email lists</Link>
      </section>
      {groups.map(({title, icon: Icon, events, scheduled}) => (
        <section key={title} className={card}>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Icon className="h-4 w-4 text-primary" aria-hidden />{title}
          </h3>
          <ul className="divide-y divide-border">
            {Object.entries(events).filter(([key]) => typeof prefs.events[key] === 'boolean').map(([key, label]) => (
              <li key={key} className={row}>
                <Label htmlFor={key}>{label}</Label>
                <Switch id={key} checked={prefs.events[key]} disabled={saving || (scheduled && prefs.unsubscribed)}
                  onCheckedChange={enabled => save({ events: { [key]: enabled } })} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section className={card}>
        <div className={row}>
          <Label htmlFor="quiet" className="flex items-center gap-2 font-semibold">
            <Moon className="h-4 w-4 text-primary" aria-hidden />Quiet hours
          </Label>
          <Switch id="quiet" disabled={saving || prefs.unsubscribed} checked={hours.enabled}
            onCheckedChange={enabled => save({quiet_hours: {...hours, enabled}})} />
        </div>
        <p className="text-sm text-muted-foreground">Pause scheduled alerts during these hours in {hours.tz}.</p>
        {hours.enabled && <HoursForm key={[hours.start, hours.end, hours.tz].join('/')}
          hours={hours} disabled={saving || prefs.unsubscribed}
          onSave={next => save({ quiet_hours: next })} />}
      </section>
    </div>
  );
}

function HoursForm({ hours, disabled, onSave }: {
  hours: NotificationQuietHours;
  disabled: boolean;
  onSave: (next: NotificationQuietHours) => void;
}) {
  const [start, setStart] = useState(hours.start.padStart(5, '0'));
  const [end, setEnd] = useState(hours.end.padStart(5, '0'));
  const unchanged = start === hours.start.padStart(5, '0') && end === hours.end.padStart(5, '0');
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
      event.preventDefault();
      if (!disabled && !unchanged && start && end) onSave({ ...hours, start, end });
    }}>
      <div className="space-y-1">
        <Label htmlFor="qh-start">From</Label>
        <Input id="qh-start" type="time" required value={start} disabled={disabled}
          onChange={event => setStart(event.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="qh-end">To</Label>
        <Input id="qh-end" type="time" required value={end} disabled={disabled}
          onChange={event => setEnd(event.target.value)} />
      </div>
      <Button type="submit" disabled={disabled || unchanged}>Save hours</Button>
    </form>
  );
}
