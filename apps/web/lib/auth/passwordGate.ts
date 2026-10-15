import 'server-only';

import type { DbTransaction } from '@openlisten/core';

import { confirmAccountPassword } from './confirmAccountPassword.ts';

export function passwordGate(
  password: string | null,
): (tx?: DbTransaction) => Promise<boolean> {
  const approval = { checked: false, granted: false };
  return async (tx) => {
    if (!approval.checked) {
      approval.checked = true;
      approval.granted =
        password !== null && (await confirmAccountPassword(password, tx));
    }
    return approval.granted;
  };
}
