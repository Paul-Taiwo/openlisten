import { schema, type Db } from '@openlisten/core';
import { sql } from 'drizzle-orm';

import { HISTORY_RETENTION_MS, PRUNE_HISTORY_ROWS } from '../constants.ts';

const { batchExecutions, projectJobHeads, projectJobRuns } = schema;

export async function pruneHistory(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - HISTORY_RETENTION_MS).toISOString();
  const batches = await db.execute(
    sql`delete from ${batchExecutions} where ctid in (select ctid from ${batchExecutions} where ${batchExecutions.state} = 'finished' and ${batchExecutions.updatedAt} < ${cutoff}::timestamptz limit ${PRUNE_HISTORY_ROWS})`,
  );
  const runs = await db.execute(
    sql`delete from ${projectJobRuns} where ctid in (select r.ctid from ${projectJobRuns} r join ${projectJobHeads} h on h.project_id = r.project_id and h.kind = r.kind where (r.state = 'cancelled' or r.disposition = 'released') and r.state not in ('uncertain') and r.updated_at < ${cutoff}::timestamptz and r.generation < h.next_generation - 1 limit ${PRUNE_HISTORY_ROWS})`,
  );
  return batches.count + runs.count;
}
