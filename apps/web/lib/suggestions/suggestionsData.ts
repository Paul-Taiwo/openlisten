import 'server-only';

import { schema, type WorkspaceContext } from '@openlisten/core';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';

import { budgetData } from '../budget/budgetData.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import { xPolling } from '../settings/xPolling.ts';
import type { SuggestionsData } from '../types.ts';

const { keywordSuggestions, mentions } = schema;

export async function suggestionsData(
  context: WorkspaceContext,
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
  const budget = await budgetData(context, projectId, now);
  const x = budget.cards.find((card) => card.provider === 'x');
  const config = serverConfig();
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
      config.X_PREVIEW_MAX_RESULTS * config.X_PRICE_PER_POST_READ,
  };
}
