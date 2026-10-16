import 'server-only';

import { schema } from '@openlisten/core';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';

import { getBudget } from '../../budget/queries/getBudget.ts';
import { serverDb } from '../../server/serverDb.ts';
import { xPolling } from '../../settings/xPolling.ts';
import type { ReadyConfig, SuggestionsData } from '../../types.ts';

const { keywordSuggestions, mentions } = schema;

export async function getSuggestions(
  ready: ReadyConfig | null,
  projectId: string,
  now: Date,
): Promise<SuggestionsData> {
  const rows = await serverDb()
    .select()
    .from(keywordSuggestions)
    .where(
      and(
        eq(keywordSuggestions.projectId, projectId),
        eq(keywordSuggestions.status, 'pending'),
      ),
    )
    .orderBy(
      sql`${keywordSuggestions.suggestedAt} desc nulls last`,
      asc(keywordSuggestions.position),
      desc(keywordSuggestions.term),
    );
  const ids = rows.flatMap((row) => row.evidence ?? []);
  const found =
    ids.length === 0
      ? []
      : await serverDb()
          .select({ id: mentions.id, sourceType: mentions.sourceType })
          .from(mentions)
          .where(
            and(eq(mentions.projectId, projectId), inArray(mentions.id, ids)),
          );
  const x =
    ready === null
      ? undefined
      : (await getBudget(ready, projectId, now)).cards.find(
          (card) => card.provider === 'x',
        );
  return {
    cards: rows.map((row) => {
      const cited = found.filter((mention) =>
        (row.evidence ?? []).includes(mention.id),
      );
      return {
        id: row.id,
        term: row.term,
        group: row.group,
        suggestedAt: row.suggestedAt?.toISOString() ?? null,
        evidenceCount: cited.length,
        sources: [...new Set(cited.map((mention) => mention.sourceType))],
      };
    }),
    xSpend:
      x === undefined
        ? null
        : { projectedUsd: x.projectedUsd, capUsd: x.capUsd },
    xPolling: await xPolling(serverDb(), projectId),
    previewWorstCaseUsd:
      ready === null
        ? null
        : ready.config.X_PREVIEW_MAX_RESULTS *
          ready.config.X_PRICE_PER_POST_READ,
  };
}
