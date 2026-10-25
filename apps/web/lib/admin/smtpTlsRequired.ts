export function smtpTlsRequired(
  scheme: string,
  port: string,
  standardPorts: readonly number[],
): boolean {
  return (
    scheme === 'smtp' && port !== '' && !standardPorts.includes(Number(port))
  );
}
