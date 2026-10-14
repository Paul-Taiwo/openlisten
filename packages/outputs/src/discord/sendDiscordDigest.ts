import { digestSections } from '../digest/digestSections.ts';
import type { Digest, OutputConfig, OutputOptions } from '../types.ts';
import { discordParts } from './discordParts.ts';
import { sendDiscordParts } from './sendDiscordParts.ts';

export async function sendDiscordDigest(
  output: Extract<OutputConfig, { kind: 'discord' }>,
  digest: Digest,
  options: OutputOptions,
): Promise<void> {
  const parts = discordParts(digestSections(digest));
  await sendDiscordParts(output, parts, options);
}
