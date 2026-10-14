import {
  HOURS_PER_DAY,
  MINUTES_PER_HOUR,
  MS_PER_MINUTE,
} from '../constants.ts';

export function mentionAge(createdAt: Date, now: Date): string {
  const minutes = Math.max(
    0,
    Math.floor((now.getTime() - createdAt.getTime()) / MS_PER_MINUTE),
  );
  if (minutes < MINUTES_PER_HOUR) return `${String(minutes)}m`;
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) return `${String(hours)}h`;
  return `${String(Math.floor(hours / HOURS_PER_DAY))}d`;
}
