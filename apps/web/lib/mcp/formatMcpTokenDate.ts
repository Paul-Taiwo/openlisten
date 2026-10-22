export function formatMcpTokenDate(value: string, includeTime = false): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
    ...(includeTime
      ? ({ hour: '2-digit', minute: '2-digit', timeZoneName: 'short' } as const)
      : {}),
  }).format(new Date(value));
}
