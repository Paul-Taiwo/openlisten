import { AUTHOR_DISPLAY_LIMIT, UNKNOWN_AUTHOR } from '../constants.ts';
import { clipText } from '../text/clipText.ts';
import type { ChatSection, Digest } from '../types.ts';

export function digestSections(digest: Digest): ChatSection[] {
  return [
    {
      text: `${digest.project.name}: ${String(digest.mentions.length)} mentions`,
    },
    ...digest.mentions.map((mention) => ({
      text: [
        `${mention.label} · ${String(mention.relevance)}/100 · ${mention.sentiment}`,
        `${mention.sourceType} · ${clipText(mention.author ?? UNKNOWN_AUTHOR, AUTHOR_DISPLAY_LIMIT)}`,
        mention.summary ?? mention.text,
      ].join('\n'),
      url: mention.url,
    })),
  ];
}
