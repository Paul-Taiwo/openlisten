import { MILLISECONDS_PER_SECOND } from '../constants.ts';
import { checkOutputResponse } from '../http/checkOutputResponse.ts';
import { fetchOutput } from '../http/fetchOutput.ts';
import type { Digest, OutputConfig, OutputOptions } from '../types.ts';
import { signWebhook } from './signWebhook.ts';

export async function sendWebhookDigest(
  output: Extract<OutputConfig, { kind: 'webhook' }>,
  digest: Digest,
  options: OutputOptions,
): Promise<void> {
  const now = (options.now ?? (() => new Date()))();
  const timestamp = String(Math.floor(now.getTime() / MILLISECONDS_PER_SECOND));
  const body = JSON.stringify({ ...digest, sentAt: now.toISOString() });
  const response = await fetchOutput(
    output.url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Openlisten-Timestamp': timestamp,
        'X-Openlisten-Signature': signWebhook(output.secret, timestamp, body),
      },
      body,
    },
    options,
  );
  checkOutputResponse(response);
}
