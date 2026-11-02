import { DISCORD_CONTENT_LIMIT } from '../constants.ts';
import { markdownSafeUrl } from '../text/markdownSafeUrl.ts';
import { splitText } from '../text/splitText.ts';
import type { ChatSection } from '../types.ts';
import { escapeDiscord } from './escapeDiscord.ts';

export function discordParts(content: ChatSection[]): string[] {
  return content.flatMap(({ text, url }) => [
    ...splitText(text, DISCORD_CONTENT_LIMIT, escapeDiscord),
    ...(url === undefined
      ? []
      : splitText(markdownSafeUrl(url), DISCORD_CONTENT_LIMIT)),
  ]);
}
