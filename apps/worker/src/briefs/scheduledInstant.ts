import { MS_PER_DAY, MS_PER_MINUTE } from '../constants.ts';
import { wallClock } from './wallClock.ts';

export function scheduledInstant(
  date: string,
  time: string,
  timeZone: string,
): Date {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const target = Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1, hour, minute);
  const offset = (instant: number) => wallClock(instant, timeZone) - instant;
  const offsets = [
    ...new Set([target - MS_PER_DAY, target, target + MS_PER_DAY].map(offset)),
  ].sort((a, b) => a - b);
  const exact = offsets
    .map((candidate) => target - candidate)
    .filter((instant) => wallClock(instant, timeZone) === target)
    .sort((a, b) => a - b);
  const [earliest] = exact;
  if (earliest !== undefined) return new Date(earliest);
  const before = offsets[0] ?? 0;
  const after = offsets.at(-1) ?? 0;
  let low = target - after;
  let high = target - before;
  while (high - low > MS_PER_MINUTE) {
    const middle =
      low + Math.floor((high - low) / 2 / MS_PER_MINUTE) * MS_PER_MINUTE;
    if (offset(middle) === after) high = middle;
    else low = middle;
  }
  return new Date(high);
}
