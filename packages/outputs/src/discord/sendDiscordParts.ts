import { DISCORD_CONTENT_LIMIT } from '../constants.ts';
import { checkWebhookResponse } from '../http/checkWebhookResponse.ts';
import { fetchOutput } from '../http/fetchOutput.ts';
import { discordResponseSchema } from '../schemas.ts';
import type { OutputConfig, OutputOptions } from '../types.ts';

export async function sendDiscordParts(
  output: Extract<OutputConfig, { kind: 'discord' }>,
  parts: string[],
  options: OutputOptions,
): Promise<void> {
  const messages: string[] = [];
  let current = '';
  for (const part of parts) {
    const next = current.length === 0 ? part : `${current}\n\n${part}`;
    if (next.length > DISCORD_CONTENT_LIMIT) {
      messages.push(current);
      current = part;
    } else {
      current = next;
    }
  }
  if (current.length > 0) messages.push(current);
  const url = new URL(output.webhookUrl);
  url.searchParams.set('wait', 'true');
  for (const content of messages) {
    const response = await fetchOutput(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      },
      options,
    );
    await checkWebhookResponse('discord', response);
    discordResponseSchema.parse(await response.json());
  }
}
