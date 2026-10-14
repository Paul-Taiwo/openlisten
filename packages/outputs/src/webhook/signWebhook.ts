import { createHmac } from 'node:crypto';

export function signWebhook(
  secret: string,
  timestamp: string,
  body: string,
): string {
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  return `v1=${signature}`;
}
