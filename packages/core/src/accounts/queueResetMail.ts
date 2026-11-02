import { accountMail } from '../db/schema.ts';
import type { DbTransaction, QueueResetMailRequest } from '../types.ts';
import { lockRecipient } from './lockRecipient.ts';
import { resetCooling } from './resetCooling.ts';

export async function queueResetMail(
  tx: DbTransaction,
  request: QueueResetMailRequest,
): Promise<boolean> {
  const email = request.email.toLowerCase();
  await lockRecipient(tx, email);
  if (await resetCooling(tx, email, request.userId, request.now)) return false;
  await tx.insert(accountMail).values({
    email,
    userId: request.userId,
    requestedBy: request.requestedBy,
    requestedAt: request.now,
    state: 'pending',
  });
  return true;
}
