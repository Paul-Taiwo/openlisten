import { sendDiscordDigest } from '../discord/sendDiscordDigest.ts';
import { sendSlackDigest } from '../slack/sendSlackDigest.ts';
import type { Digest, DigestOutputConfig, OutputOptions } from '../types.ts';
import { sendWebhookDigest } from '../webhook/sendWebhookDigest.ts';

export async function sendDigest(
  output: DigestOutputConfig,
  digest: Digest,
  options: OutputOptions,
): Promise<void> {
  if (digest.mentions.length === 0) return;
  switch (output.kind) {
    case 'slack':
      return sendSlackDigest(output, digest, options);
    case 'discord':
      return sendDiscordDigest(output, digest, options);
    case 'webhook':
      return sendWebhookDigest(output, digest, options);
  }
}
