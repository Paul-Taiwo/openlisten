import { inArray, lt } from 'drizzle-orm';

import {
  RESET_MAIL_PRUNE_BATCH,
  RESET_MAIL_RETENTION_MS,
} from '../constants.ts';
import { accountMail } from '../db/schema.ts';
import type { Db } from '../types.ts';

export async function pruneResetMail(db: Db, now: Date): Promise<void> {
  await db.delete(accountMail).where(
    inArray(
      accountMail.id,
      db
        .select({ id: accountMail.id })
        .from(accountMail)
        .where(
          lt(
            accountMail.finishedAt,
            new Date(now.getTime() - RESET_MAIL_RETENTION_MS),
          ),
        )
        .limit(RESET_MAIL_PRUNE_BATCH)
        .for('update', { skipLocked: true }),
    ),
  );
}
