import { and, asc, count, eq, gt, inArray, isNull, lt } from 'drizzle-orm';

import {
  EMAIL_VERIFICATION_PURPOSE,
  RESET_MAIL_BATCH,
  RESET_MAIL_STALE_MS,
  RESET_MAIL_TIMEOUT_MS,
  VERIFY_LINK_MS,
  VERIFY_LIVE_LINKS_MAX,
  VERIFY_PAGE_PATH,
} from '../constants.ts';
import {
  accountMail,
  accountTokens,
  securityEvents,
  users,
} from '../db/schema.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import { readSystemEmail } from '../settings/readSystemEmail.ts';
import type { ClaimedMail, VerifyMailDeps } from '../types.ts';
import { accountDigest } from './accountDigest.ts';
import { accountLinkUrl } from './accountLinkUrl.ts';
import { accountTokenValue } from './accountTokenValue.ts';
import { lockRecipient } from './lockRecipient.ts';

export async function runVerifyMail(deps: VerifyMailDeps): Promise<void> {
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
              eq(accountMail.kind, 'verify'),
              lt(
                accountMail.claimedAt,
                new Date(now().getTime() - RESET_MAIL_STALE_MS),
              ),
            ),
          )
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
              eq(accountMail.kind, 'verify'),
            ),
          )
          .orderBy(asc(accountMail.requestedAt), asc(accountMail.id))
          .limit(RESET_MAIL_BATCH)
          .for('update', { skipLocked: true }),
      ),
    )
    .returning();

  for (const row of rows.map((claimed) => ({ ...claimed, claimedAt }))) {
    const issued = await db.transaction(async (tx) => {
      await lockRecipient(tx, row.email);
      const [user] =
        row.userId === null
          ? []
          : await tx
              .select()
              .from(users)
              .where(eq(users.id, row.userId))
              .for('update');
      const [still] = await tx
        .select({ id: accountMail.id })
        .from(accountMail)
        .where(ownClaim(row))
        .for('update');
      if (still === undefined) return null;
      const at = now();
      const smtp = await readSystemEmail(tx, deps.key);
      const [links] =
        user === undefined
          ? []
          : await tx
              .select({ total: count() })
              .from(accountTokens)
              .where(
                and(
                  eq(accountTokens.userId, user.id),
                  eq(accountTokens.purpose, EMAIL_VERIFICATION_PURPOSE),
                  isNull(accountTokens.consumedAt),
                  isNull(accountTokens.revokedAt),
                  gt(accountTokens.expiresAt, at),
                ),
              );
      const eligible =
        user?.disabledAt === null &&
        user.emailVerifiedAt === null &&
        user.email.toLowerCase() === row.email &&
        at.getTime() - row.requestedAt.getTime() < VERIFY_LINK_MS &&
        (links?.total ?? 0) < VERIFY_LIVE_LINKS_MAX &&
        smtp.status === 'ok' &&
        sendable(row);
      if (!eligible) {
        await tx
          .update(accountMail)
          .set({ state: 'skipped', finishedAt: at })
          .where(eq(accountMail.id, row.id));
        return null;
      }
      const token = accountTokenValue();
      const expiresAt = new Date(at.getTime() + VERIFY_LINK_MS);
      await tx.insert(accountTokens).values({
        purpose: EMAIL_VERIFICATION_PURPOSE,
        userId: user.id,
        invitationId: row.invitationId,
        tokenDigest: accountDigest(token),
        createdAt: at,
        expiresAt,
      });
      return { token, smtp, expiresAt, userId: user.id };
    });
    if (issued === null) continue;

    let sent = false;
    let reclaim = true;
    if (sendable(row)) {
      try {
        await deps.send(issued.smtp, {
          to: row.email,
          link: accountLinkUrl(deps.appUrl, VERIFY_PAGE_PATH, issued.token),
          expiresAt: issued.expiresAt,
        });
        sent = true;
        reclaim = false;
      } catch (error) {
        reclaim = deps.rejected(error);
        logger.warn(
          { operation: 'account.verify-send', ...safeErrorDiagnostic(error) },
          'Email confirmation was not confirmed as sent',
        );
      }
    }

    await db.transaction(async (tx) => {
      await lockRecipient(tx, row.email);
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, issued.userId))
        .for('update');
      const [finished] = await tx
        .update(accountMail)
        .set({ state: sent ? 'sent' : 'failed', finishedAt: now() })
        .where(ownClaim(row))
        .returning({ id: accountMail.id });
      if (reclaim)
        await tx
          .update(accountTokens)
          .set({ revokedAt: now() })
          .where(
            and(
              eq(accountTokens.tokenDigest, accountDigest(issued.token)),
              isNull(accountTokens.consumedAt),
              isNull(accountTokens.revokedAt),
            ),
          );
      if (finished === undefined) return;
      await tx.insert(securityEvents).values({
        at: now(),
        actorUserId: issued.userId,
        operation: sent ? 'account.verify-sent' : 'account.verify-send-failed',
        result: 'ok',
        targetType: 'user',
        targetId: issued.userId,
      });
    });
  }
}
