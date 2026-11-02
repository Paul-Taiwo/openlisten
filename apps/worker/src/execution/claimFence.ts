import { schema } from '@openlisten/core';
import { sql, type SQL } from 'drizzle-orm';

import type { BatchClaim } from '../types.ts';

const { batchExecutions } = schema;

export function claimFence(claim: BatchClaim): SQL {
  return sql`exists (select 1 from ${batchExecutions} where ${batchExecutions.family} = ${claim.family} and ${batchExecutions.batchId} = ${claim.batchId} and ${batchExecutions.token} = ${claim.token} and ${batchExecutions.state} = 'running')`;
}
