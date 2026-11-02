import { schema, type Db } from '@openlisten/core';
import { and, eq, inArray } from 'drizzle-orm';

import type { Transaction } from '../types.ts';

const { deliveries } = schema;

export async function settledMentionIds(
  executor: Db | Transaction,
  routeId: string,
  mentionIds: string[],
): Promise<Set<string>> {
  const rows = await executor
    .select({ mentionId: deliveries.mentionId })
    .from(deliveries)
    .where(
      and(
        eq(deliveries.routeId, routeId),
        inArray(deliveries.mentionId, mentionIds),
        inArray(deliveries.status, ['sent', 'failed']),
      ),
    );
  return new Set(rows.map((row) => row.mentionId));
}
