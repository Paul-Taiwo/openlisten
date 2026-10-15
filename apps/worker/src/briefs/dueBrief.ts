import { localDate, type BriefSchedule } from '@openlisten/core';

import { ISO_DATE_LENGTH, LATE_TICKS, MS_PER_MINUTE } from '../constants.ts';
import { scheduledInstant } from './scheduledInstant.ts';

export function dueBrief(
  schedule: BriefSchedule,
  now: Date,
  tickMinutes: number,
): Date | null {
  const today = localDate(now, schedule.timezone);
  const due = scheduledInstant(today, schedule.time, schedule.timezone);
  if (now >= due) return due;
  const [year, month, day] = today.split('-').map(Number);
  const yesterday = new Date(
    Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) - 1),
  )
    .toISOString()
    .slice(0, ISO_DATE_LENGTH);
  const previous = scheduledInstant(
    yesterday,
    schedule.time,
    schedule.timezone,
  );
  return now.getTime() - previous.getTime() <
    LATE_TICKS * tickMinutes * MS_PER_MINUTE
    ? previous
    : null;
}
