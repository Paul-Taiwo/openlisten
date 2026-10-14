import { timingSafeEqual } from 'node:crypto';

import { webhookSignatureSchema } from '../schemas.ts';
import { signWebhook } from './signWebhook.ts';

export function verifyWebhook(
  secret: string,
  timestamp: string,
  body: string,
  signature: string,
): boolean {
  if (!webhookSignatureSchema.safeParse(signature).success) return false;
  return timingSafeEqual(
    Buffer.from(signature.slice(3), 'hex'),
    Buffer.from(signWebhook(secret, timestamp, body).slice(3), 'hex'),
  );
}
