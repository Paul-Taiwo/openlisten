import { schema } from '@openlisten/core';
import type { Classification } from '@openlisten/llm';
import { and, eq, isNull, or } from 'drizzle-orm';

import { lockContentHashes } from '../locks/lockContentHashes.ts';
import type { ClassifyContext } from '../types.ts';

const { mentions } = schema;

export async function saveClassifications(
  context: ClassifyContext,
  labels: Map<string, Classification>,
): Promise<number> {
  if (labels.size === 0) return 0;
  await context.deps.db.transaction(async (tx) => {
    await lockContentHashes(
      tx,
      context.project.id,
      [...labels.keys()].flatMap((id) => context.hashOf.get(id) ?? []),
    );
    for (const [id, classification] of labels) {
      await tx
        .update(mentions)
        .set({ ...classification, classifiedAt: context.now() })
        .where(
          and(
            or(eq(mentions.id, id), eq(mentions.duplicateOf, id)),
            isNull(mentions.classifiedAt),
          ),
        );
    }
  });
  return labels.size;
}
