import type { DbTransaction } from '@openlisten/core';

import { serverAccounts } from '../server/serverAccounts.ts';
import type { ProvenStepUp } from '../types.ts';

export function superAdminHolder(proven: ProvenStepUp) {
  return async (tx: DbTransaction): Promise<string | null> => {
    const holder = await serverAccounts().stepUpHolds(
      proven.token,
      proven.proof,
      tx,
    );
    return holder?.superAdmin === true ? holder.userId : null;
  };
}
