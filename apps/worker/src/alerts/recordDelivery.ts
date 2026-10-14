import { schema } from '@openlisten/core';
import { sql } from 'drizzle-orm';

import type { DeliveryRecord, Transaction } from '../types.ts';

const { deliveries } = schema;

export async function recordDelivery(
  tx: Transaction,
  record: DeliveryRecord,
): Promise<void> {
  await tx
    .insert(deliveries)
    .values(
      record.mentionIds.map((mentionId) => ({
        routeId: record.routeId,
        mentionId,
        status: record.status,
        lastError: record.lastError,
        externalUrl: record.externalUrl,
        updatedAt: record.updatedAt,
      })),
    )
    .onConflictDoUpdate({
      target: [deliveries.routeId, deliveries.mentionId],
      set: {
        status: sql`excluded.status`,
        attempts: sql`${deliveries.attempts} + 1`,
        lastError: sql`excluded.last_error`,
        externalUrl: sql`excluded.external_url`,
        updatedAt: sql`excluded.updated_at`,
      },
    });
}
