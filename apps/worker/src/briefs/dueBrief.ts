import { localDate, type BriefSchedule } from '@openlisten/core';

import { ISO_DATE_LENGTH } from '../constants.ts';
import { scheduledInstant } from './scheduledInstant.ts';

export function dueBrief(schedule: BriefSchedule, now: Date): Date {
  const today = localDate(now, schedule.timezone);
  const due = scheduledInstant(today, schedule.time, schedule.timezone);
  if (now >= due) return due;
  const [year, month, day] = today.split('-').map(Number);
  const yesterday = new Date(
    Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) - 1),
  )
    .toISOString()
    .slice(0, ISO_DATE_LENGTH);
  return scheduledInstant(yesterday, schedule.time, schedule.timezone);
}
