import type { RouteMatch } from '@openlisten/core';
import type { AlertMention } from '@openlisten/outputs';

export function matchesRoute(
  match: RouteMatch,
  mention: AlertMention,
): boolean {
  return (
    (match.label === undefined ||
      match.label === mention.label ||
      match.label === mention.parentLabel) &&
    (match.minRelevance === undefined ||
      mention.relevance >= match.minRelevance) &&
    (match.source === undefined || match.source === mention.sourceType)
  );
}
