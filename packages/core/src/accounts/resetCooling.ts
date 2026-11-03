import { and, eq, gt, inArray, ne, or, sql } from 'drizzle-orm';

import {
  PASSWORD_RESET_PURPOSE,
  RESET_MAIL_COOLDOWN_MS,
} from '../constants.ts';
import { accountMail, accountTokens } from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';

export async function resetCooling(
  tx: DbTransaction,
  email: string,
  userId: string | null,
  now: Date,
): Promise<boolean> {
  const since = new Date(now.getTime() - RESET_MAIL_COOLDOWN_MS);
  const [mail] = await tx
    .select({ id: accountMail.id })
    .from(accountMail)
    .where(
      and(
        sql`lower(${accountMail.email}) = ${email.toLowerCase()}`,
        eq(accountMail.kind, 'reset'),
        or(
          inArray(accountMail.state, ['pending', 'sending']),
          and(
            ne(accountMail.state, 'skipped'),
            gt(accountMail.finishedAt, since),
          ),
        ),
      ),
    )
    .limit(1);
  if (mail !== undefined) return true;
  if (userId === null) return false;
  const [grant] = await tx
    .select({ id: accountTokens.id })
    .from(accountTokens)
    .where(
      and(
        eq(accountTokens.userId, userId),
        eq(accountTokens.purpose, PASSWORD_RESET_PURPOSE),
        gt(accountTokens.createdAt, since),
      ),
    )
    .limit(1);
  return grant !== undefined;
}
