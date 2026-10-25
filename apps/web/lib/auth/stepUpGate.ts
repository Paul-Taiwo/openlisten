import 'server-only';

import type { Capability, Db, DbTransaction } from '@openlisten/core';

import { serverAccounts } from '../server/serverAccounts.ts';
import type { ActionContext, StepUpGate } from '../types.ts';
import { liveAuthority } from './liveAuthority.ts';
import { stepUpProof } from './stepUpProof.ts';

export async function stepUpGate(
  context: ActionContext,
  password: string | null,
): Promise<StepUpGate> {
  const proven = password === null ? null : await stepUpProof(password);
  const live = liveAuthority(context);
  return {
    proven: proven !== null,
    live,
    holds: async (
      db: Db | DbTransaction,
      capabilities: Capability[],
    ): Promise<boolean> => {
      if (proven === null || context.principal.kind !== 'session') return false;
      const actor = await serverAccounts().stepUpHolds(
        proven.token,
        proven.proof,
        db,
      );
      return (
        actor?.sessionId === context.principal.sessionId &&
        (await live(db, capabilities))
      );
    },
  };
}
