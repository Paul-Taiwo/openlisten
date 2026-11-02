import { UNCLASSIFIED_GROUP } from '../constants.ts';
import type { FeedMention, FeedSection } from '../types.ts';
import { labelName } from './labelName.ts';

export function feedSections(
  mentions: FeedMention[],
  grouped: boolean,
): FeedSection[] {
  if (!grouped) return [{ key: 'all', title: undefined, items: mentions }];
  const group = (mention: FeedMention) =>
    mention.parentLabel ?? UNCLASSIFIED_GROUP;
  return [...new Set(mentions.map(group))].map((parent) => ({
    key: parent,
    title: parent === UNCLASSIFIED_GROUP ? 'Not classified' : labelName(parent),
    items: mentions.filter((mention) => group(mention) === parent),
  }));
}
