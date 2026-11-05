'use server';

import {
  ACCOUNT_DELETED,
  deleteAccount,
  safeErrorDiagnostic,
} from '@openlisten/core';
import { cookies } from 'next/headers';

import { actionOrigin } from '../../auth/actionOrigin.ts';
import { currentActor } from '../../auth/currentActor.ts';
import { stepUpProof } from '../../auth/stepUpProof.ts';
import { DELETE_ACCOUNT_FAILED_LOG, SESSION_COOKIE } from '../../constants.ts';
import { deleteAccountInputSchema } from '../../schemas.ts';
import { serverAccounts } from '../../server/serverAccounts.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import type { DeleteAccountOutcome } from '../../types.ts';

export async function deleteAccountAction(
  input: unknown,
): Promise<DeleteAccountOutcome> {
  if (!(await actionOrigin())) return { status: 'forbidden' };
  const actor = await currentActor();
  if (actor === null) return { status: 'forbidden' };
  const parsed = deleteAccountInputSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' };
  try {
    const proven = await stepUpProof(parsed.data.password);
    if (proven === null) return { status: 'password' };
    const outcome = await deleteAccount(serverDb(), {
      userId: actor.userId,
      now: new Date(),
      authorize: async (tx) =>
        (await serverAccounts().stepUpHolds(proven.token, proven.proof, tx))
          ?.sessionId === actor.sessionId,
    });
    if (outcome.status === 'refused') return { status: 'forbidden' };
    if (outcome.status === 'ok') (await cookies()).delete(SESSION_COOKIE);
    return outcome;
  } catch (error) {
    serverLogger().error(
      { operation: ACCOUNT_DELETED, ...safeErrorDiagnostic(error) },
      DELETE_ACCOUNT_FAILED_LOG,
    );
    return { status: 'failed' };
  }
}
