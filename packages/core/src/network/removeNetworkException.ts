import { and, eq } from 'drizzle-orm';

import { NETWORK_EXCEPTION_REMOVED } from '../constants.ts';
import { networkExceptions } from '../db/schema.ts';
import { networkExceptionRemovalSchema } from '../schemas.ts';
import type { Db, DbTransaction, NetworkExceptionOutcome } from '../types.ts';
import { exceptionScopeCondition } from './exceptionScopeCondition.ts';
import { lockPolicyScope } from './lockPolicyScope.ts';
import { recordPolicyChange } from './recordPolicyChange.ts';

export async function removeNetworkException(
  db: Db,
  input: unknown,
  now: Date,
  authorize: (tx: DbTransaction) => Promise<string | null>,
): Promise<NetworkExceptionOutcome> {
  const parsed = networkExceptionRemovalSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' };
  const { scope, revision, id } = parsed.data;
  return db.transaction(async (tx): Promise<NetworkExceptionOutcome> => {
    const locked = await lockPolicyScope(tx, scope);
    if (locked === null) return { status: 'missing' };
    if (locked.revision !== revision) return { status: 'conflict' };
    const actorUserId = await authorize(tx);
    if (actorUserId === null) return { status: 'password' };
    const [removed] = await tx
      .delete(networkExceptions)
      .where(and(exceptionScopeCondition(scope), eq(networkExceptions.id, id)))
      .returning({ id: networkExceptions.id });
    if (removed === undefined) return { status: 'missing' };
    await recordPolicyChange(
      tx,
      scope,
      {
        actorUserId,
        operation: NETWORK_EXCEPTION_REMOVED,
        exceptionId: removed.id,
      },
      now,
    );
    return { status: 'ok', id: removed.id };
  });
}
