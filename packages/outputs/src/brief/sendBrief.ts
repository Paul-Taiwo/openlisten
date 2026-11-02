import { discordParts } from '../discord/discordParts.ts';
import { sendDiscordParts } from '../discord/sendDiscordParts.ts';
import { sendSlackBlocks } from '../slack/sendSlackBlocks.ts';
import { slackBlocks } from '../slack/slackBlocks.ts';
import type { Brief, DigestOutputConfig, OutputOptions } from '../types.ts';
import { sendSignedWebhook } from '../webhook/sendSignedWebhook.ts';
import { briefSections } from './briefSections.ts';

export async function sendBrief(
  output: DigestOutputConfig,
  brief: Brief,
  options: OutputOptions,
): Promise<void> {
  switch (output.kind) {
    case 'slack':
      return sendSlackBlocks(
        output,
        slackBlocks(briefSections(brief)),
        options,
      );
    case 'discord':
      return sendDiscordParts(
        output,
        discordParts(briefSections(brief)),
        options,
      );
    case 'webhook':
      return sendSignedWebhook(output, { ...brief, type: 'brief' }, options);
  }
}
