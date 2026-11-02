export function formatDate(
  date: Date,
  timeZone: string,
  parts: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, ...parts }).format(date);
}
