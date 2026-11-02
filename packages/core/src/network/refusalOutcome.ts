import type { OutboundRefusalOutcome } from '../types.ts';
import { OutboundRefusedError } from './outboundRefusedError.ts';

export function refusalOutcome(error: unknown): OutboundRefusalOutcome | null {
  if (error instanceof OutboundRefusedError) return `refused-${error.kind}`;
  return error instanceof Error ? refusalOutcome(error.cause) : null;
}
