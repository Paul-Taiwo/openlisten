export function bareHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '');
}
