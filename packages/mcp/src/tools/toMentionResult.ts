import type { Mention } from '@openlisten/core';
import { clipText } from '@openlisten/outputs';

import { MENTION_TEXT_LIMIT } from '../constants.ts';
import type { MentionResult } from '../types.ts';

export function toMentionResult(mention: Mention): MentionResult {
  return {
    id: mention.id,
    url: mention.url,
    source: mention.sourceType,
    author: mention.author,
    postedAt: mention.createdAt.toISOString(),
    label: mention.label,
    parentLabel: mention.parentLabel,
    relevance: mention.relevance,
    sentiment: mention.sentiment,
    summary: mention.summary,
    text: clipText(mention.text, MENTION_TEXT_LIMIT),
    handled: mention.handled,
    dismissed: mention.dismissed,
  };
}
