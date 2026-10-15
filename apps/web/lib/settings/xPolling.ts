import 'server-only';

import { schema, type Db } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import type { DbTransaction } from '../types.ts';

const { sources } = schema;

export async function xPolling(
  db: Db | DbTransaction,
  projectId: string,
): Promise<boolean> {
  const [xSource] = await db
    .select({ id: sources.id })
    .from(sources)
    .where(
      and(
        eq(sources.projectId, projectId),
        eq(sources.type, 'x'),
        eq(sources.enabled, true),
      ),
    );
  return xSource !== undefined;
}
