import type { Digest, OutputConfig, OutputOptions } from '../types.ts';
import { sendSignedWebhook } from './sendSignedWebhook.ts';

export async function sendWebhookDigest(
  output: Extract<OutputConfig, { kind: 'webhook' }>,
  digest: Digest,
  options: OutputOptions,
): Promise<void> {
  await sendSignedWebhook(output, { ...digest, type: 'mentions' }, options);
}
