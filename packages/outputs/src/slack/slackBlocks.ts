import { OPEN_MENTION_LABEL, SLACK_SECTION_LIMIT } from '../constants.ts';
import { splitText } from '../text/splitText.ts';
import type { ChatSection, SlackBlock } from '../types.ts';
import { escapeSlack } from './escapeSlack.ts';

const DIVIDER: SlackBlock = { type: 'divider' };

function sections(text: string): SlackBlock[] {
  return splitText(text, SLACK_SECTION_LIMIT, escapeSlack).map((part) => ({
    type: 'section',
    text: { type: 'mrkdwn', text: part, verbatim: true },
  }));
}

export function slackBlocks(content: ChatSection[]): SlackBlock[] {
  return content.flatMap(({ text, url, linkLabel = OPEN_MENTION_LABEL }) => {
    const body = sections(text);
    if (url === undefined) return body;
    const target = escapeSlack(
      url.replaceAll('|', '%7C').replaceAll('<', '%3C').replaceAll('>', '%3E'),
    );
    const link = `<${target}|${escapeSlack(linkLabel)}>`;
    return link.length > SLACK_SECTION_LIMIT
      ? [...body, ...sections(url), DIVIDER]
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
          DIVIDER,
        ];
  });
}
