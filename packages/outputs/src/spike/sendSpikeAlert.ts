import { discordParts } from '../discord/discordParts.ts';
import { sendDiscordParts } from '../discord/sendDiscordParts.ts';
import { sendSlackBlocks } from '../slack/sendSlackBlocks.ts';
import { slackBlocks } from '../slack/slackBlocks.ts';
import type {
  DigestOutputConfig,
  OutputOptions,
  SpikeAlert,
} from '../types.ts';
import { sendSignedWebhook } from '../webhook/sendSignedWebhook.ts';
import { spikeSections } from './spikeSections.ts';

export async function sendSpikeAlert(
  output: DigestOutputConfig,
  alert: SpikeAlert,
  options: OutputOptions,
): Promise<void> {
  switch (output.kind) {
    case 'slack':
      return sendSlackBlocks(
        output,
        slackBlocks(spikeSections(alert)),
        options,
      );
    case 'discord':
      return sendDiscordParts(
        output,
        discordParts(spikeSections(alert)),
        options,
      );
    case 'webhook':
      return sendSignedWebhook(output, { ...alert, type: 'spike' }, options);
  }
}
