import { and, eq, gt, inArray, or, sql } from 'drizzle-orm';

import { RESET_MAIL_COOLDOWN_MS } from '../constants.ts';
import { accountMail } from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';
import { lockRecipient } from './lockRecipient.ts';

export async function queueVerifyMail(
  tx: DbTransaction,
  user: { id: string; email: string },
  now: Date,
  invitationId: string | null,
): Promise<boolean> {
  const email = user.email.toLowerCase();
  await lockRecipient(tx, email);
  const since = new Date(now.getTime() - RESET_MAIL_COOLDOWN_MS);
  const [recent] = await tx
    .select({ id: accountMail.id })
    .from(accountMail)
    .where(
      and(
        sql`lower(${accountMail.email}) = ${email}`,
        eq(accountMail.kind, 'verify'),
        or(
          inArray(accountMail.state, ['pending', 'sending']),
          gt(accountMail.requestedAt, since),
        ),
      ),
    )
    .limit(1);
  if (recent !== undefined) return false;
  await tx.insert(accountMail).values({
    email,
    userId: user.id,
    requestedBy: user.id,
    requestedAt: now,
    invitationId,
    kind: 'verify',
    state: 'pending',
  });
  return true;
}
