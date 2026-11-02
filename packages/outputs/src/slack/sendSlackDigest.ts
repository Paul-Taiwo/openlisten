import { digestSections } from '../digest/digestSections.ts';
import type { Digest, OutputConfig, OutputOptions } from '../types.ts';
import { sendSlackBlocks } from './sendSlackBlocks.ts';
import { slackBlocks } from './slackBlocks.ts';

export async function sendSlackDigest(
  output: Extract<OutputConfig, { kind: 'slack' }>,
  digest: Digest,
  options: OutputOptions,
): Promise<void> {
  const blocks = slackBlocks(digestSections(digest));
  await sendSlackBlocks(output, blocks, options);
}
