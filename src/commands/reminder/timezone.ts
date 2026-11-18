import { find } from 'geo-tz';

export const DEFAULT_REMINDER_TIMEZONE = 'America/New_York';

// Cache by coordinates, not user, so .weather set takes effect immediately.
const zones = new Map<string, string>();

export function resolveReminderTimezone(latlng?: string): string {
  if (!latlng) return DEFAULT_REMINDER_TIMEZONE;
  const cached = zones.get(latlng);
  if (cached) return cached;
  const parts = latlng.split(',');
  if (parts.length !== 2 || parts.some((part) => !part.trim())) return DEFAULT_REMINDER_TIMEZONE;
  const [lat, lng] = parts.map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return DEFAULT_REMINDER_TIMEZONE;
  }
  const zone = find(lat, lng)[0] || DEFAULT_REMINDER_TIMEZONE;
  if (zones.size >= 1000) zones.clear();
  zones.set(latlng, zone);
  return zone;
}
