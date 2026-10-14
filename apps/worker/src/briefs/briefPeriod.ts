import { ISO_DATE_LOCALE } from '@openlisten/core';

import { BRIEF_PERIOD_HOURS, MS_PER_HOUR } from '../constants.ts';
import type { BriefPeriod } from '../types.ts';

export function briefPeriod(end: Date, timeZone: string): BriefPeriod {
  return {
    date: new Intl.DateTimeFormat(ISO_DATE_LOCALE, { timeZone }).format(end),
    start: new Date(end.getTime() - BRIEF_PERIOD_HOURS * MS_PER_HOUR),
    end,
  };
}
