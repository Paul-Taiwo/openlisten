import { and, asc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';

import {
  ACCOUNT_LINK_MS,
  PASSWORD_RESET_PURPOSE,
  RESET_MAIL_BATCH,
  RESET_MAIL_COOLDOWN_MS,
  RESET_MAIL_STALE_MS,
  RESET_MAIL_TIMEOUT_MS,
  RESET_PAGE_PATH,
} from '../constants.ts';
import {
  accountMail,
  accountTokens,
  securityEvents,
  users,
} from '../db/schema.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import { readSystemEmail } from '../settings/readSystemEmail.ts';
import type { ClaimedMail, ResetMailDeps } from '../types.ts';
import { accountDigest } from './accountDigest.ts';
import { accountLinkUrl } from './accountLinkUrl.ts';
import { lockRecipient } from './lockRecipient.ts';
import { mintResetGrant } from './mintResetGrant.ts';

export async function runResetMail(deps: ResetMailDeps): Promise<void> {
  const { db, now, logger } = deps;
  const ownClaim = (row: ClaimedMail) =>
    and(
      eq(accountMail.id, row.id),
      eq(accountMail.state, 'sending'),
      eq(accountMail.claimedAt, row.claimedAt),
    );
  const sendable = (row: ClaimedMail) =>
    now().getTime() - row.claimedAt.getTime() <
    RESET_MAIL_STALE_MS - RESET_MAIL_TIMEOUT_MS;

  await db
    .update(accountMail)
    .set({ state: 'failed', finishedAt: now() })
    .where(
      inArray(
        accountMail.id,
        db
          .select({ id: accountMail.id })
          .from(accountMail)
          .where(
            and(
              eq(accountMail.state, 'sending'),
              eq(accountMail.kind, 'reset'),
              lt(
                accountMail.claimedAt,
                new Date(now().getTime() - RESET_MAIL_STALE_MS),
              ),
            ),
          )
          .orderBy(asc(accountMail.claimedAt), asc(accountMail.id))
          .limit(RESET_MAIL_BATCH)
          .for('update', { skipLocked: true }),
      ),
    );

  const claimedAt = now();
  const rows = await db
    .update(accountMail)
    .set({ state: 'sending', claimedAt })
    .where(
      inArray(
        accountMail.id,
        db
          .select({ id: accountMail.id })
          .from(accountMail)
          .where(
            and(
              eq(accountMail.state, 'pending'),
              eq(accountMail.kind, 'reset'),
            ),
          )
          .orderBy(asc(accountMail.requestedAt), asc(accountMail.id))
          .limit(RESET_MAIL_BATCH)
          .for('update', { skipLocked: true }),
      ),
    )
    .returning();
  const claimed = rows.map((row) => ({ ...row, claimedAt }));

  for (const row of claimed) {
    const issued = await db.transaction(async (tx) => {
      await lockRecipient(tx, row.email);
      const [user] = await tx
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = ${row.email}`)
        .for('update');
      const [still] = await tx
        .select({ id: accountMail.id })
        .from(accountMail)
        .where(ownClaim(row))
        .for('update');
      if (still === undefined) return null;
      const at = now();
      const smtp = await readSystemEmail(tx, deps.key);
      const [newer] =
        user === undefined
          ? []
          : await tx
              .select({ id: accountTokens.id })
              .from(accountTokens)
              .where(
                and(
                  eq(accountTokens.userId, user.id),
                  eq(accountTokens.purpose, PASSWORD_RESET_PURPOSE),
                  gt(
                    accountTokens.createdAt,
                    new Date(
                      row.requestedAt.getTime() - RESET_MAIL_COOLDOWN_MS,
                    ),
                  ),
                ),
              )
              .limit(1);
      const eligible =
        user?.disabledAt === null &&
        (row.userId === null || row.userId === user.id) &&
        user.passwordChangedAt < row.requestedAt &&
        at.getTime() - row.requestedAt.getTime() < ACCOUNT_LINK_MS &&
        newer === undefined &&
        smtp.status === 'ok' &&
        sendable(row);
      if (!eligible) {
        await tx
          .update(accountMail)
          .set({ state: 'skipped', finishedAt: at })
          .where(eq(accountMail.id, row.id));
        return null;
      }
      const token = await mintResetGrant(tx, {
        userId: user.id,
        actorUserId: row.requestedBy,
        now: at,
      });
      return { token, smtp, userId: user.id };
    });
    if (issued === null) continue;

    const [live] = await db
      .select({ expiresAt: accountTokens.expiresAt })
      .from(accountTokens)
      .where(
        and(
          eq(accountTokens.tokenDigest, accountDigest(issued.token)),
          isNull(accountTokens.consumedAt),
          isNull(accountTokens.revokedAt),
        ),
      );
    let sent = false;
    if (live !== undefined && sendable(row)) {
      try {
        await deps.send(issued.smtp, {
          to: row.email,
          link: accountLinkUrl(deps.appUrl, RESET_PAGE_PATH, issued.token),
          expiresAt: live.expiresAt,
        });
        sent = true;
      } catch (error) {
        logger.warn(
          { operation: 'account.reset-send', ...safeErrorDiagnostic(error) },
          'Password reset email was not confirmed',
        );
      }
    }

    await db.transaction(async (tx) => {
      const [finished] = await tx
        .update(accountMail)
        .set({ state: sent ? 'sent' : 'failed', finishedAt: now() })
        .where(ownClaim(row))
        .returning({ id: accountMail.id });
      if (finished === undefined) return;
      await tx.insert(securityEvents).values({
        at: now(),
        actorUserId: row.requestedBy,
        operation: sent ? 'account.reset-sent' : 'account.reset-send-failed',
        result: 'ok',
        targetType: 'user',
        targetId: issued.userId,
      });
    });
  }
}
