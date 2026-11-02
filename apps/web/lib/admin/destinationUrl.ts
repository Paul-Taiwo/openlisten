export function destinationUrl(
  scheme: string,
  host: string,
  port: number,
): string {
  return `${scheme}://${host.includes(':') ? `[${host}]` : host}:${String(port)}`;
}
