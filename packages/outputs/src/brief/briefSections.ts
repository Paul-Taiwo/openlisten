import {
  AI_SUMMARY_LABEL,
  AUTHOR_DISPLAY_LIMIT,
  BRIEF_PROJECT_DISPLAY_LIMIT,
  OPEN_FEED_LABEL,
  SOURCE_DISPLAY_NAMES,
  UNKNOWN_AUTHOR,
} from '../constants.ts';
import { clipText } from '../text/clipText.ts';
import { markdownSafeUrl } from '../text/markdownSafeUrl.ts';
import { postPreview } from '../text/postPreview.ts';
import type {
  AlertMention,
  Brief,
  BriefPileOn,
  ChatSection,
} from '../types.ts';

function aiLine(text: string): string {
  return `${AI_SUMMARY_LABEL} ${text}`;
}

function mentionSection(
  mention: AlertMention,
  reason: string | null,
): ChatSection {
  return {
    text: [
      `${SOURCE_DISPLAY_NAMES[mention.sourceType] ?? mention.sourceType} · ${clipText(mention.author ?? UNKNOWN_AUTHOR, AUTHOR_DISPLAY_LIMIT)} · ${String(mention.relevance)}/100`,
      postPreview(mention),
      ...(reason === null ? [] : [aiLine(reason)]),
    ].join('\n'),
    url: markdownSafeUrl(mention.url),
  };
}

function pileOnLine(pileOn: BriefPileOn): string {
  const tags =
    pileOn.founderTags > 0
      ? `, ${String(pileOn.founderTags)} tagging founders`
      : '';
  return `Pile-on: ${String(pileOn.mentions)} mentions from ${String(pileOn.authors)} people in ${String(pileOn.windowMinutes)} minutes${tags}.`;
}

function overflowSections(brief: Brief): ChatSection[] {
  if (brief.overflow.length === 0) return [];
  const total = brief.overflow.reduce((sum, item) => sum + item.count, 0);
  const text = `${String(total)} more relevant not shown: ${brief.overflow
    .map((item) => `${item.label} ${String(item.count)}`)
    .join(', ')}.`;
  return [
    brief.feedUrl === null
      ? { text }
      : {
          text,
          url: markdownSafeUrl(brief.feedUrl),
          linkLabel: OPEN_FEED_LABEL,
        },
  ];
}

export function briefSections(brief: Brief): ChatSection[] {
  const heading = `${clipText(brief.project.name, BRIEF_PROJECT_DISPLAY_LIMIT)} · ${brief.date} · ${String(brief.mentionsSeen)} found · ${String(brief.relevantCount)} relevant`;
  const pileOns = brief.pileOns.map((pileOn) => ({ text: pileOnLine(pileOn) }));
  if (brief.quiet && pileOns.length === 0)
    return [{ text: `${heading}\nQuiet day.` }];
  if (brief.quiet)
    return [
      { text: heading },
      ...pileOns,
      { text: 'No new relevant mentions were ready for this brief.' },
    ];
  return [
    { text: heading },
    ...pileOns,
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
    ...overflowSections(brief),
  ];
}
