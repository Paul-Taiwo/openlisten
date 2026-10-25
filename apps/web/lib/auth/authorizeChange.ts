import 'server-only';

import type { Capability, Db, DbTransaction } from '@openlisten/core';

import type { StepUpGate } from '../types.ts';

export async function authorizeChange(
  gate: StepUpGate,
  db: Db | DbTransaction,
  capabilities: Capability[],
  sensitive: boolean,
): Promise<'ok' | 'password' | 'failed'> {
  if (sensitive && !gate.proven) return 'password';
  if (!(await gate.live(db, capabilities))) return 'failed';
  if (!sensitive) return 'ok';
  return (await gate.holds(db, capabilities)) ? 'ok' : 'password';
}
