import { SLACK_BLOCK_LIMIT } from '../constants.ts';
import { checkWebhookResponse } from '../http/checkWebhookResponse.ts';
import { fetchOutput } from '../http/fetchOutput.ts';
import { slackResponseSchema } from '../schemas.ts';
import type { OutputConfig, OutputOptions, SlackBlock } from '../types.ts';

export async function sendSlackBlocks(
  output: Extract<OutputConfig, { kind: 'slack' }>,
  blocks: SlackBlock[],
  options: OutputOptions,
): Promise<void> {
  for (let index = 0; index < blocks.length; index += SLACK_BLOCK_LIMIT) {
    const response = await fetchOutput(
      output.webhookUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blocks: blocks.slice(index, index + SLACK_BLOCK_LIMIT),
          unfurl_links: false,
          unfurl_media: false,
        }),
      },
      options,
    );
    await checkWebhookResponse('slack', response);
    slackResponseSchema.parse((await response.text()).trim());
  }
}
