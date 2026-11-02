import type { FeedMention } from '../types.ts';
import { feedSections } from './feedSections.ts';

export function visibleMentions(
  mentions: FeedMention[],
  grouped: boolean,
  collapsed: ReadonlySet<string>,
): FeedMention[] {
  return feedSections(mentions, grouped)
    .filter((section) => !collapsed.has(section.key))
    .flatMap((section) => section.items);
}
