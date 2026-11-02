import { NETWORK_COPY, NETWORK_SMTP_TLS_LABELS } from '../constants.ts';
import type { NetworkExceptionRow } from '../types.ts';

export function exceptionLine(row: NetworkExceptionRow): string {
  const target =
    row.cidr === null || row.addresses === null
      ? row.address
      : `${row.cidr} (${row.addresses} addresses)`;
  return [
    row.scheme,
    row.host === target ? target : `${row.host} at ${target}`,
    `port ${String(row.port)}`,
    row.smtpTls === null
      ? NETWORK_COPY.noRedirects
      : NETWORK_SMTP_TLS_LABELS[row.smtpTls],
  ].join(' · ');
}
