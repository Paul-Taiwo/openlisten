import {
  DEFAULT_OUTBOUND_PORTS,
  SMTP_IMPLICIT_TLS_PORT,
} from '../constants.ts';
import type {
  OutboundException,
  OutboundScope,
  OutboundTarget,
  SmtpTlsMode,
} from '../types.ts';
import { decideOutbound } from './decideOutbound.ts';

export function smtpTlsMode(
  scope: OutboundScope,
  port: number,
  exceptions: readonly OutboundException[],
  target: OutboundTarget,
): SmtpTlsMode | null {
  if (port === SMTP_IMPLICIT_TLS_PORT) return 'implicit';
  if (DEFAULT_OUTBOUND_PORTS.smtp.some((known) => known === port))
    return 'starttls';
  const match = exceptions.find(
    (exception) => decideOutbound(scope, [exception], target).allowed,
  );
  return match?.smtpTls ?? null;
}
