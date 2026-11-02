import { schema } from '@openlisten/core';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { claimFence } from '../execution/claimFence.ts';
import { lockContentHashes } from '../locks/lockContentHashes.ts';
import type { ClassifyContext } from '../types.ts';

const { mentions } = schema;

export async function stampClassified(
  context: ClassifyContext,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return;
  const { claim, project } = context;
  await context.deps.db.transaction(async (tx) => {
    await lockContentHashes(
      tx,
      project.id,
      ids.flatMap((id) => context.hashOf.get(id) ?? []),
    );
    const originals = await tx
      .update(mentions)
      .set({ classifiedAt: context.now() })
      .where(
        and(
          inArray(mentions.id, ids),
          eq(mentions.projectId, project.id),
          eq(mentions.classifyBatchId, claim.batchId),
          isNull(mentions.classifiedAt),
          claimFence(claim),
        ),
      )
      .returning({ id: mentions.id });
    if (originals.length === 0) return;
    await tx
      .update(mentions)
      .set({ classifiedAt: context.now() })
      .where(
        and(
          inArray(
            mentions.duplicateOf,
            originals.map(({ id }) => id),
          ),
          eq(mentions.projectId, project.id),
          isNull(mentions.classifiedAt),
        ),
      );
  });
}
