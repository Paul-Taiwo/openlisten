import {
  AI_SUMMARY_LABEL,
  AUTHOR_DISPLAY_LIMIT,
  BRIEF_PROJECT_DISPLAY_LIMIT,
  SPIKE_POST_TEXT_LIMIT,
  UNKNOWN_AUTHOR,
} from '../constants.ts';
import { clipText } from '../text/clipText.ts';
import { markdownSafeUrl } from '../text/markdownSafeUrl.ts';
import type { AlertMention, Brief, ChatSection } from '../types.ts';

function aiLine(text: string): string {
  return `${AI_SUMMARY_LABEL} ${text}`;
}

function mentionSection(
  mention: AlertMention,
  reason: string | null,
): ChatSection {
  return {
    text: [
      `${mention.sourceType} · ${clipText(mention.author ?? UNKNOWN_AUTHOR, AUTHOR_DISPLAY_LIMIT)} · ${String(mention.relevance)}/100`,
      clipText(mention.summary ?? mention.text, SPIKE_POST_TEXT_LIMIT),
      ...(reason === null ? [] : [aiLine(reason)]),
    ].join('\n'),
    url: markdownSafeUrl(mention.url),
  };
}

export function briefSections(brief: Brief): ChatSection[] {
  const heading = `${clipText(brief.project.name, BRIEF_PROJECT_DISPLAY_LIMIT)} · ${brief.date} · ${String(brief.mentionsSeen)} mentions seen · ${String(brief.relevantCount)} relevant`;
  if (brief.quiet) return [{ text: `${heading}\nQuiet day.` }];
  return [
    { text: heading },
    ...brief.actions.flatMap(({ mention, reason }, index) => [
      { text: `Action ${String(index + 1)}` },
      mentionSection(mention, reason),
    ]),
    ...(brief.overview === null ? [] : [{ text: aiLine(brief.overview) }]),
    ...brief.groups.flatMap((group) => [
      {
        text: [
          group.label,
          ...(group.summary === null ? [] : [aiLine(group.summary)]),
        ].join('\n'),
      },
      ...group.mentions.map((mention) => mentionSection(mention, null)),
    ]),
  ];
}
