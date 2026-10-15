import 'server-only';

import type { DbTransaction } from '@openlisten/core';
import { cookies } from 'next/headers';

import { SESSION_COOKIE } from '../constants.ts';
import { passwordSchema } from '../schemas.ts';
import { serverAccounts } from '../server/serverAccounts.ts';
import { actionOrigin } from './actionOrigin.ts';
import { clientAddress } from './clientAddress.ts';
import { currentActor } from './currentActor.ts';

export async function confirmAccountPassword(
  password: string,
  tx?: DbTransaction,
): Promise<boolean> {
  if (!(await actionOrigin())) return false;
  const parsed = passwordSchema.safeParse(password);
  const actor = await currentActor(tx);
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (
    !parsed.success ||
    actor === null ||
    !actor.operator ||
    token === undefined
  )
    return false;
  return serverAccounts().confirmPassword(
    token,
    parsed.data,
    await clientAddress(),
    tx,
  );
}
