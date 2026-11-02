import 'server-only';

import { schema } from '@openlisten/core';
import { and, eq, inArray, ne, notInArray } from 'drizzle-orm';

import type { DbTransaction } from '../types.ts';

const { routes } = schema;

export async function saveBriefRoutes(
  tx: DbTransaction,
  projectId: string,
  selected: readonly string[],
): Promise<void> {
  const eligible = and(
    eq(routes.projectId, projectId),
    ne(routes.outputType, 'linear'),
  );
  if (selected.length > 0)
    await tx
      .update(routes)
      .set({ briefs: true })
      .where(and(eligible, inArray(routes.id, [...selected])));
  await tx
    .update(routes)
    .set({ briefs: false })
    .where(
      selected.length > 0
        ? and(eligible, notInArray(routes.id, [...selected]))
        : eligible,
    );
}
