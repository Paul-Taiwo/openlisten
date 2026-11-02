'use server';

import { removeNetworkException } from '@openlisten/core';

import { actionOrigin } from '../auth/actionOrigin.ts';
import { currentActor } from '../auth/currentActor.ts';
import { stepUpProof } from '../auth/stepUpProof.ts';
import { networkRemovalSchema } from '../schemas.ts';
import { serverAccounts } from '../server/serverAccounts.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverLogger } from '../server/serverLogger.ts';
import type { NetworkOutcome } from '../types.ts';

export async function removeNetworkExceptionAction(
  form: unknown,
  password: unknown,
): Promise<NetworkOutcome> {
  if (!(await actionOrigin())) return { status: 'failed' };
  const actor = await currentActor();
  if (actor?.superAdmin !== true) return { status: 'forbidden' };
  const parsed = networkRemovalSchema.safeParse(form);
  if (!parsed.success) return { status: 'invalid', keys: [] };
  const { workspaceId, revision, id } = parsed.data;
  const proven = await stepUpProof(password);
  if (proven === null) return { status: 'password' };
  const outcome = await removeNetworkException(
    serverDb(),
    { scope: { kind: 'workspace', workspaceId }, revision, id },
    new Date(),
    async (tx) => {
      const holder = await serverAccounts().stepUpHolds(
        proven.token,
        proven.proof,
        tx,
      );
      return holder?.superAdmin === true ? holder.userId : null;
    },
  );
  if (outcome.status === 'ok' || outcome.status === 'unchanged') {
    serverLogger().info(
      { actorUserId: proven.proof.userId, workspaceId, exceptionId: id },
      'Network exception removed',
    );
    return { status: 'ok' };
  }
  return outcome.status === 'invalid'
    ? { status: 'invalid', keys: [] }
    : { status: outcome.status };
}
