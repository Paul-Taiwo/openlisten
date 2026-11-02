import 'server-only';

import { schema } from '@openlisten/core';
import { and, eq, ne } from 'drizzle-orm';

import type { DbTransaction } from '../types.ts';

const { routes } = schema;

export async function briefRoutesCurrent(
  tx: DbTransaction,
  projectId: string,
  shown: readonly string[],
): Promise<boolean> {
  const eligible = await tx
    .select({ id: routes.id })
    .from(routes)
    .where(
      and(eq(routes.projectId, projectId), ne(routes.outputType, 'linear')),
    );
  return (
    eligible.length === shown.length &&
    eligible.every(({ id }) => shown.includes(id))
  );
}
