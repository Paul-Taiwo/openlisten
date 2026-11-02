import 'server-only';

import type { DbTransaction } from '@openlisten/core';
import { cookies } from 'next/headers';

import { SESSION_COOKIE } from '../constants.ts';
import { serverAccounts } from '../server/serverAccounts.ts';

export async function currentActor(tx?: DbTransaction) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token === undefined ? null : serverAccounts().resolve(token, tx);
}
