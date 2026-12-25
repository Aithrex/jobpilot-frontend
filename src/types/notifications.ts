/** Mirrors services.notifications.service.get_prefs. Event writes are partial.
 * Quiet hours, unlike events, are replaced as a whole by the server. */
export interface NotificationQuietHours {
  enabled: boolean;
  start: string;
  end: string;
  tz: string;
}

export interface NotificationPrefs {
  unsubscribed: boolean;
  events: Record<string, boolean>;
  quiet_hours: NotificationQuietHours;
}

export function validPrefs(value: NotificationPrefs | undefined): value is NotificationPrefs {
  const hours = value?.quiet_hours;
  return typeof value?.unsubscribed === 'boolean'
    && !!value.events && typeof value.events === 'object' && !Array.isArray(value.events)
    && Object.values(value.events).every(v => typeof v === 'boolean')
    && typeof hours?.enabled === 'boolean'
    && typeof hours.tz === 'string' && hours.tz.length > 0
    && [hours.start, hours.end].every(t => typeof t === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(t));
}
