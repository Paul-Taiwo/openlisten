import {
  AUTHOR_DISPLAY_LIMIT,
  SOURCE_DISPLAY_NAMES,
  UNKNOWN_AUTHOR,
} from '../constants.ts';
import { clipText } from '../text/clipText.ts';
import { labelDisplay } from '../text/labelDisplay.ts';
import { postPreview } from '../text/postPreview.ts';
import type { ChatSection, Digest } from '../types.ts';

export function digestSections(digest: Digest): ChatSection[] {
  const count = digest.mentions.length;
  return [
    {
      text: `${digest.project.name}: ${String(count)} new ${count === 1 ? 'mention' : 'mentions'}`,
    },
    ...digest.mentions.map((mention) => ({
      text: [
        `${labelDisplay(mention.label)} · ${String(mention.relevance)}/100 · ${mention.sentiment}`,
        `${SOURCE_DISPLAY_NAMES[mention.sourceType] ?? mention.sourceType} · ${clipText(mention.author ?? UNKNOWN_AUTHOR, AUTHOR_DISPLAY_LIMIT)}`,
        postPreview(mention),
      ].join('\n'),
      url: mention.url,
    })),
  ];
}
