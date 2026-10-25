'use server';

import {
  OAUTH_APPLICATION_SAVED,
  oauthApplicationChangeSchema,
  safeErrorDiagnostic,
  saveOAuthApplication,
} from '@openlisten/core';

import { actionOrigin } from '../../auth/actionOrigin.ts';
import { currentActor } from '../../auth/currentActor.ts';
import { stepUpProof } from '../../auth/stepUpProof.ts';
import { OAUTH_APPLICATION_FAILED_LOG } from '../../constants.ts';
import { acknowledgementSchema } from '../../schemas.ts';
import { serverAccounts } from '../../server/serverAccounts.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import type { OAuthApplicationActionOutcome } from '../../types.ts';

export async function saveOAuthApplicationAction(
  change: unknown,
  password: unknown,
  acknowledged: unknown,
): Promise<OAuthApplicationActionOutcome> {
  try {
    if (!(await actionOrigin())) return 'failed';
    const actor = await currentActor();
    if (actor?.superAdmin !== true) return 'forbidden';
    const parsed = oauthApplicationChangeSchema.safeParse(change);
    const acknowledgement = acknowledgementSchema.safeParse(acknowledged);
    if (!parsed.success || !acknowledgement.success) return 'invalid';
    const proven = await stepUpProof(password);
    if (proven === null) return 'password';
    return await saveOAuthApplication(serverDb(), process.env, parsed.data, {
      acknowledged: acknowledgement.data,
      actorUserId: actor.userId,
      now: new Date(),
      authorize: async (tx) =>
        (await serverAccounts().stepUpHolds(proven.token, proven.proof, tx))
          ?.superAdmin === true,
    });
  } catch (error) {
    serverLogger().error(
      { operation: OAUTH_APPLICATION_SAVED, ...safeErrorDiagnostic(error) },
      OAUTH_APPLICATION_FAILED_LOG,
    );
    return 'failed';
  }
}
