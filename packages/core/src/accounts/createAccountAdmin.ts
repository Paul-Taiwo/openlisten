import { eq } from 'drizzle-orm';

import {
  AUTH_RATE_WINDOW_SECONDS,
  MS_PER_SECOND,
  RESET_PAGE_PATH,
} from '../constants.ts';
import { securityEvents, users } from '../db/schema.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import { readSystemEmail } from '../settings/readSystemEmail.ts';
import type {
  AccountUser,
  AccountsOptions,
  AdminAccountRequest,
  AdminResetOutcome,
  AdminResetRequest,
  AdminUnlockOutcome,
  DbTransaction,
  SignInStatus,
} from '../types.ts';
import { accountLinkUrl } from './accountLinkUrl.ts';
import { createAccountLimiter } from './createAccountLimiter.ts';
import { lockRecipient } from './lockRecipient.ts';
import { mintResetGrant } from './mintResetGrant.ts';
import { queueResetMail } from './queueResetMail.ts';
import { resetCooling } from './resetCooling.ts';

export function createAccountAdmin(options: AccountsOptions) {
  const { db, now, logger } = options;
  const limiter = createAccountLimiter(options);

  async function audit(
    tx: DbTransaction,
    operation: string,
    actorUserId: string,
    targetId: string,
  ) {
    await tx.insert(securityEvents).values({
      at: now(),
      actorUserId,
      operation,
      result: 'ok',
      targetType: 'user',
      targetId,
    });
  }

  async function lockTarget(tx: DbTransaction, targetId: string) {
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, targetId))
      .for('update');
    return user?.disabledAt === null ? user : null;
  }

  async function reset(request: AdminResetRequest): Promise<AdminResetOutcome> {
    const [target] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, request.targetId));
    if (target === undefined) return { status: 'missing' };
    const email = target.email.toLowerCase();
    return db.transaction(async (tx) => {
      await lockRecipient(tx, email);
      const user = await lockTarget(tx, request.targetId);
      if (user?.email.toLowerCase() !== email) return { status: 'missing' };
      const actorId = await request.authorize(tx);
      if (actorId === null) return { status: 'password' };
      if (actorId === user.id) return { status: 'self' };
      const mailer = await readSystemEmail(tx, request.key);
      if (mailer.status === 'unusable') return { status: 'email-broken' };
      if (mailer.status === 'ok') {
        const queued = await queueResetMail(tx, {
          email,
          userId: user.id,
          requestedBy: actorId,
          now: now(),
        });
        if (!queued) return { status: 'cooldown' };
        await audit(tx, 'account.reset-requested', actorId, user.id);
        return { status: 'sent' };
      }
      if (await resetCooling(tx, email, user.id, now()))
        return { status: 'cooldown' };
      const token = await mintResetGrant(tx, {
        userId: user.id,
        actorUserId: actorId,
        now: now(),
      });
      return {
        status: 'link',
        link: accountLinkUrl(request.appUrl, RESET_PAGE_PATH, token),
      };
    });
  }

  async function unlock(
    request: AdminAccountRequest,
  ): Promise<AdminUnlockOutcome> {
    const target = await db.transaction(async (tx) => {
      const user = await lockTarget(tx, request.targetId);
      if (user === null) return 'missing';
      const actorId = await request.authorize(tx);
      if (actorId === null) return 'password';
      await audit(tx, 'account.unlock-requested', actorId, user.id);
      return user;
    });
    if (target === 'missing' || target === 'password') return target;
    try {
      await limiter.clearIdentity('login', target.email.toLowerCase());
      await limiter.clearIdentity('step-up', target.id);
      return 'ok';
    } catch (error) {
      logger?.warn(
        { operation: 'account.unlock', ...safeErrorDiagnostic(error) },
        'Sign-in limits were not cleared',
      );
      return 'failed';
    }
  }

  async function signInStatus(user: AccountUser): Promise<SignInStatus> {
    const windowMs = AUTH_RATE_WINDOW_SECONDS * MS_PER_SECOND;
    const until = new Date(
      (Math.floor(now().getTime() / windowMs) + 1) * windowMs,
    );
    try {
      const limited =
        (await limiter.identityLimited('login', user.email.toLowerCase())) ||
        (await limiter.identityLimited('step-up', user.id));
      return { status: limited ? 'limited' : 'clear', until };
    } catch (error) {
      logger?.warn(
        { operation: 'account.sign-in-status', ...safeErrorDiagnostic(error) },
        'Sign-in limit status is unavailable',
      );
      return { status: 'unavailable', until };
    }
  }

  return { reset, unlock, signInStatus };
}
