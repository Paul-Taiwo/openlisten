import { CORE_LABELS, schema } from '@openlisten/core';
import { and, eq, gte, isNull, or, sql } from 'drizzle-orm';

import type { FeedParams } from '../types.ts';

const { mentions } = schema;

export function feedFilters(projectId: string, params: FeedParams) {
  const parent = CORE_LABELS.find((core) => core === params.label);
  return and(
    eq(mentions.projectId, projectId),
    isNull(mentions.duplicateOf),
    params.status === 'open'
      ? and(eq(mentions.handled, false), eq(mentions.dismissed, false))
      : undefined,
    params.status === 'handled' ? eq(mentions.handled, true) : undefined,
    params.status === 'dismissed' ? eq(mentions.dismissed, true) : undefined,
    params.q === ''
      ? undefined
      : sql`to_tsvector('simple', ${mentions.text}) @@ websearch_to_tsquery('simple', ${params.q})`,
    params.label === null
      ? undefined
      : or(
          eq(mentions.label, params.label),
          parent === undefined ? undefined : eq(mentions.parentLabel, parent),
        ),
    params.source === null ? undefined : eq(mentions.sourceType, params.source),
    params.min === 0 ? undefined : gte(mentions.relevance, params.min),
  );
}
