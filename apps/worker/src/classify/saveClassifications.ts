import { schema } from '@openlisten/core';
import type { Classification } from '@openlisten/llm';
import { and, eq, isNull } from 'drizzle-orm';

import { claimFence } from '../execution/claimFence.ts';
import { lockContentHashes } from '../locks/lockContentHashes.ts';
import type { ClassifyContext } from '../types.ts';

const { mentions } = schema;

export async function saveClassifications(
  context: ClassifyContext,
  labels: Map<string, Classification>,
  stamp = true,
): Promise<number> {
  const classifiedAt = stamp ? context.now() : null;
  if (labels.size === 0) return 0;
  const { claim, project } = context;
  await context.deps.db.transaction(async (tx) => {
    await lockContentHashes(
      tx,
      project.id,
      [...labels.keys()].flatMap((id) => context.hashOf.get(id) ?? []),
    );
    for (const [id, classification] of labels) {
      const [original] = await tx
        .update(mentions)
        .set({ ...classification, classifiedAt })
        .where(
          and(
            eq(mentions.id, id),
            eq(mentions.projectId, project.id),
            eq(mentions.classifyBatchId, claim.batchId),
            isNull(mentions.classifiedAt),
            claimFence(claim),
          ),
        )
        .returning({ id: mentions.id });
      if (original === undefined) continue;
      await tx
        .update(mentions)
        .set({ ...classification, classifiedAt })
        .where(
          and(
            eq(mentions.duplicateOf, original.id),
            eq(mentions.projectId, project.id),
            isNull(mentions.classifiedAt),
          ),
        );
    }
  });
  return labels.size;
}
