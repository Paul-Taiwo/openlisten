import { schema } from '@openlisten/core';
import { eq, or } from 'drizzle-orm';

import { lockContentHashes } from '../locks/lockContentHashes.ts';
import type { ClassifyContext } from '../types.ts';

const { mentions } = schema;

export async function saveSummaries(
  context: ClassifyContext,
  summaries: Map<string, string>,
): Promise<void> {
  if (summaries.size === 0) return;
  await context.deps.db.transaction(async (tx) => {
    await lockContentHashes(
      tx,
      context.project.id,
      [...summaries.keys()].flatMap((id) => context.hashOf.get(id) ?? []),
    );
    for (const [id, summary] of summaries) {
      await tx
        .update(mentions)
        .set({ summary })
        .where(or(eq(mentions.id, id), eq(mentions.duplicateOf, id)));
    }
  });
}
