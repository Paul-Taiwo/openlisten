import { and, eq } from 'drizzle-orm';

import { NETWORK_EXCEPTION_APPROVED } from '../constants.ts';
import { networkExceptions } from '../db/schema.ts';
import { networkExceptionApprovalSchema } from '../schemas.ts';
import type { Db, DbTransaction, NetworkExceptionOutcome } from '../types.ts';
import { exceptionScopeCondition } from './exceptionScopeCondition.ts';
import { lockPolicyScope } from './lockPolicyScope.ts';
import { recordPolicyChange } from './recordPolicyChange.ts';

export async function approveNetworkException(
  db: Db,
  input: unknown,
  now: Date,
  authorize: (tx: DbTransaction) => Promise<string | null>,
): Promise<NetworkExceptionOutcome> {
  const parsed = networkExceptionApprovalSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' };
  const approval = parsed.data;
  const { scope } = approval;
  return db.transaction(async (tx): Promise<NetworkExceptionOutcome> => {
    const locked = await lockPolicyScope(tx, scope);
    if (locked === null) return { status: 'missing' };
    if (locked.revision !== approval.revision) return { status: 'conflict' };
    const actorUserId = await authorize(tx);
    if (actorUserId === null) return { status: 'password' };
    if (!locked.active) return { status: 'suspended' };
    const [existing] = await tx
      .select()
      .from(networkExceptions)
      .where(
        and(
          exceptionScopeCondition(scope),
          eq(networkExceptions.scheme, approval.scheme),
          eq(networkExceptions.host, approval.host),
          eq(networkExceptions.port, approval.port),
          eq(networkExceptions.address, approval.address),
        ),
      );
    if (existing !== undefined)
      return existing.cidr === (approval.cidr ?? null) &&
        existing.smtpTls === (approval.smtpTls ?? null) &&
        existing.label === approval.label
        ? { status: 'unchanged', id: existing.id }
        : { status: 'exists' };
    const [row] = await tx
      .insert(networkExceptions)
      .values({
        scope: scope.kind,
        workspaceId: scope.kind === 'workspace' ? scope.workspaceId : null,
        scheme: approval.scheme,
        host: approval.host,
        port: approval.port,
        address: approval.address,
        cidr: approval.cidr ?? null,
        smtpTls: approval.smtpTls ?? null,
        label: approval.label,
        createdBy: actorUserId,
        createdAt: now,
      })
      .returning({ id: networkExceptions.id });
    if (row === undefined) throw new Error('The exception was not stored');
    await recordPolicyChange(
      tx,
      scope,
      {
        actorUserId,
        operation: NETWORK_EXCEPTION_APPROVED,
        exceptionId: row.id,
      },
      now,
    );
    return { status: 'ok', id: row.id };
  });
}
