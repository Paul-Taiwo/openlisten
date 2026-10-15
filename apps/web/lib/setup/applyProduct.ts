import 'server-only';

import { schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { HANDLE_PREFIX, KEYWORD_CHOICES_MAX } from '../constants.ts';
import type { DbTransaction, ProductFields } from '../types.ts';

const { keywordSuggestions, projects } = schema;

export async function applyProduct(
  tx: DbTransaction,
  projectId: string,
  product: ProductFields,
): Promise<'ok' | 'full'> {
  const { xHandle } = product;
  if (xHandle !== null) {
    const term = `${HANDLE_PREFIX}${xHandle}`;
    const stored = await tx
      .select({ term: keywordSuggestions.term })
      .from(keywordSuggestions)
      .where(eq(keywordSuggestions.projectId, projectId));
    const listed = stored.some(
      (row) => row.term.toLowerCase() === term.toLowerCase(),
    );
    if (!listed && stored.length >= KEYWORD_CHOICES_MAX) return 'full';
    if (!listed)
      await tx
        .insert(keywordSuggestions)
        .values({ projectId, term, group: 'handle' });
  }
  await tx.update(projects).set(product).where(eq(projects.id, projectId));
  return 'ok';
}
