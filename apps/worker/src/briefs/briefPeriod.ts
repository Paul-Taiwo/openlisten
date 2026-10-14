import { localDate } from '@openlisten/core';

import { BRIEF_PERIOD_HOURS, MS_PER_HOUR } from '../constants.ts';
import type { BriefPeriod } from '../types.ts';

export function briefPeriod(end: Date, timeZone: string): BriefPeriod {
  return {
    date: localDate(end, timeZone),
    start: new Date(end.getTime() - BRIEF_PERIOD_HOURS * MS_PER_HOUR),
    end,
  };
}
