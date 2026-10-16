import { schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { claimFence } from '../execution/claimFence.ts';
import { lockContentHashes } from '../locks/lockContentHashes.ts';
import type { ClassifyContext } from '../types.ts';

const { mentions } = schema;

export async function saveSummaries(
  context: ClassifyContext,
  summaries: Map<string, string>,
): Promise<void> {
  if (summaries.size === 0) return;
  const { claim, project } = context;
  await context.deps.db.transaction(async (tx) => {
    await lockContentHashes(
      tx,
      project.id,
      [...summaries.keys()].flatMap((id) => context.hashOf.get(id) ?? []),
    );
    for (const [id, summary] of summaries) {
      const [original] = await tx
        .update(mentions)
        .set({ summary })
        .where(
          and(
            eq(mentions.id, id),
            eq(mentions.projectId, project.id),
            eq(mentions.classifyBatchId, claim.batchId),
            claimFence(claim),
          ),
        )
        .returning({ id: mentions.id });
      if (original === undefined) continue;
      await tx
        .update(mentions)
        .set({ summary })
        .where(
          and(
            eq(mentions.duplicateOf, original.id),
            eq(mentions.projectId, project.id),
          ),
        );
    }
  });
}
