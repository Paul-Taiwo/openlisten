import { OutboundRefusedError } from './outboundRefusedError.ts';

export function policyRefusal(error: unknown): boolean {
  let link = error;
  while (link instanceof Error) {
    if (link instanceof OutboundRefusedError) return true;
    link = link.cause;
  }
  return false;
}
