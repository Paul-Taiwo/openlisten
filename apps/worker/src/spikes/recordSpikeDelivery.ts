import { schema } from '@openlisten/core';
import { sql } from 'drizzle-orm';

import type { SpikeDeliveryRecord, Transaction } from '../types.ts';

const { spikeDeliveries } = schema;

export async function recordSpikeDelivery(
  tx: Transaction,
  record: SpikeDeliveryRecord,
): Promise<void> {
  await tx
    .insert(spikeDeliveries)
    .values(record)
    .onConflictDoUpdate({
      target: [spikeDeliveries.spikeId, spikeDeliveries.routeId],
      set: {
        status: sql`excluded.status`,
        attempts: sql`${spikeDeliveries.attempts} + 1`,
        lastError: sql`excluded.last_error`,
        updatedAt: sql`excluded.updated_at`,
      },
    });
}
