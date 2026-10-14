import { DISCORD_CONTENT_LIMIT } from '../constants.ts';
import { checkOutputResponse } from '../http/checkOutputResponse.ts';
import { fetchOutput } from '../http/fetchOutput.ts';
import { discordResponseSchema } from '../schemas.ts';
import { markdownSafeUrl } from '../text/markdownSafeUrl.ts';
import { splitText } from '../text/splitText.ts';
import type { Digest, OutputConfig, OutputOptions } from '../types.ts';
import { escapeDiscord } from './escapeDiscord.ts';

export async function sendDiscordDigest(
  output: Extract<OutputConfig, { kind: 'discord' }>,
  digest: Digest,
  options: OutputOptions,
): Promise<void> {
  const parts = [
    ...splitText(
      `${digest.project.name}: ${String(digest.mentions.length)} mentions`,
      DISCORD_CONTENT_LIMIT,
      escapeDiscord,
    ),
    ...digest.mentions.flatMap((mention) => [
      ...splitText(
        [
          `${mention.label} · ${String(mention.relevance)}/100 · ${mention.sentiment}`,
          `${mention.sourceType} · ${mention.author ?? 'unknown author'}`,
          mention.summary ?? mention.text,
        ].join('\n'),
        DISCORD_CONTENT_LIMIT,
        escapeDiscord,
      ),
      ...splitText(markdownSafeUrl(mention.url), DISCORD_CONTENT_LIMIT),
    ]),
  ];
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
    checkOutputResponse(response);
    discordResponseSchema.parse(await response.json());
  }
}
