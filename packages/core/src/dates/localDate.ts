import { ISO_DATE_LOCALE } from '../constants.ts';

export function localDate(moment: Date, timeZone: string): string {
  return new Intl.DateTimeFormat(ISO_DATE_LOCALE, { timeZone }).format(moment);
}
