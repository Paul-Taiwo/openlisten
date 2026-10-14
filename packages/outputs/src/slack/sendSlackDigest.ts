import { SLACK_BLOCK_LIMIT, SLACK_SECTION_LIMIT } from '../constants.ts';
import { checkOutputResponse } from '../http/checkOutputResponse.ts';
import { fetchOutput } from '../http/fetchOutput.ts';
import { slackResponseSchema } from '../schemas.ts';
import { splitText } from '../text/splitText.ts';
import type {
  Digest,
  OutputConfig,
  OutputOptions,
  SlackBlock,
} from '../types.ts';
import { escapeSlack } from './escapeSlack.ts';

function sections(text: string): SlackBlock[] {
  return splitText(text, SLACK_SECTION_LIMIT, escapeSlack).map((part) => ({
    type: 'section',
    text: { type: 'mrkdwn', text: part, verbatim: true },
  }));
}

export async function sendSlackDigest(
  output: Extract<OutputConfig, { kind: 'slack' }>,
  digest: Digest,
  options: OutputOptions,
): Promise<void> {
  const blocks = [
    ...sections(
      `${digest.project.name}: ${String(digest.mentions.length)} mentions`,
    ),
    ...digest.mentions.flatMap((mention) => {
      const body = sections(
        [
          `${mention.label} · ${String(mention.relevance)}/100 · ${mention.sentiment}`,
          `${mention.sourceType} · ${mention.author ?? 'unknown author'}`,
          mention.summary ?? mention.text,
        ].join('\n'),
      );
      const url = escapeSlack(
        mention.url
          .replaceAll('|', '%7C')
          .replaceAll('<', '%3C')
          .replaceAll('>', '%3E'),
      );
      const link = `<${url}|Open mention>`;
      return link.length > SLACK_SECTION_LIMIT
        ? [...body, ...sections(mention.url)]
        : [
            ...body,
            {
              type: 'section' as const,
              text: {
                type: 'mrkdwn' as const,
                text: link,
                verbatim: true as const,
              },
            },
          ];
    }),
  ];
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
    checkOutputResponse(response);
    slackResponseSchema.parse((await response.text()).trim());
  }
}
