import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';

import {
  ACCOUNT_LINK_MS,
  ACCOUNT_SESSION_MS,
  DEFAULT_WORKSPACE_ID,
  CLAIM_TOKEN_PURPOSES,
  RECOVERY_PURPOSE,
  SETTINGS_ROW_ID,
} from '../constants.ts';
import {
  accountTokens,
  adminState,
  memberships,
  securityEvents,
  sessions,
  users,
} from '../db/schema.ts';
import {
  accountLoginSchema,
  accountChangeSchema,
  recoverAccountSchema,
  resetAccountSchema,
  accountEmailRequestSchema,
  bootstrapAccountSchema,
  issueAccountTokenSchema,
  opaqueTokenSchema,
} from '../schemas.ts';
import type {
  AccountSession,
  AccountsOptions,
  AccountUser,
  Db,
  DbTransaction,
  SessionPrincipal,
  StepUpProof,
} from '../types.ts';
import { accountDigest } from './accountDigest.ts';
import { accountTokenValue } from './accountTokenValue.ts';
import { lockBootstrap } from './lockBootstrap.ts';
import { createAccountLimiter } from './createAccountLimiter.ts';
import { tenancyEnabled } from './tenancyEnabled.ts';
import { createPasswordHasher } from './createPasswordHasher.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import { queueResetMail } from './queueResetMail.ts';

export function createAccounts(
  options: AccountsOptions,
  passwords = createPasswordHasher(),
) {
  const { db, now, logger } = options;
  const limiter = createAccountLimiter(options);
  let dummyHash: Promise<string> | undefined;

  async function event(
    tx: DbTransaction,
    operation: string,
    userId: string,
    actorUserId: string | null = userId,
  ) {
    await tx.insert(securityEvents).values({
      at: now(),
      actorUserId,
      operation,
      result: 'ok',
      targetType: 'user',
      targetId: userId,
    });
  }

  async function replacePassword(
    tx: DbTransaction,
    userId: string,
    passwordHash: string,
    tokenId: string,
  ) {
    await tx
      .update(users)
      .set({ passwordHash, passwordChangedAt: now() })
      .where(eq(users.id, userId));
    await tx
      .update(accountTokens)
      .set({ consumedAt: now() })
      .where(eq(accountTokens.id, tokenId));
    await tx
      .update(accountTokens)
      .set({ revokedAt: now() })
      .where(
        and(
          eq(accountTokens.userId, userId),
          isNull(accountTokens.consumedAt),
          isNull(accountTokens.revokedAt),
        ),
      );
    await tx
      .update(sessions)
      .set({ revokedAt: now() })
      .where(eq(sessions.userId, userId));
  }

  async function afterPasswordChange(reservation: string[], user: AccountUser) {
    const cleanup = await Promise.allSettled([
      limiter.release(reservation),
      limiter.clearIdentity('login', user.email.toLowerCase()),
      limiter.clearIdentity('step-up', user.id),
    ]);
    for (const step of cleanup)
      if (step.status === 'rejected')
        logger?.warn(
          {
            operation: 'account.clear-limits',
            ...safeErrorDiagnostic(step.reason),
          },
          'Sign-in limits were not cleared',
        );
  }

  async function issueToken(input: unknown): Promise<string | null> {
    const parsed = issueAccountTokenSchema.safeParse(input);
    if (!parsed.success) return null;
    const request = parsed.data;
    return db.transaction(async (tx) => {
      const state = await lockBootstrap(tx);
      if (request.purpose === 'password-reset') {
        const [user] = await tx
          .select()
          .from(users)
          .where(sql`lower(${users.email}) = ${request.email}`)
          .for('update');
        if (user?.disabledAt !== null) return null;
        await tx
          .update(accountTokens)
          .set({ revokedAt: now() })
          .where(
            and(
              eq(accountTokens.userId, user.id),
              isNull(accountTokens.consumedAt),
              isNull(accountTokens.revokedAt),
            ),
          );
        const token = accountTokenValue();
        await tx.insert(accountTokens).values({
          purpose: 'password-reset',
          userId: user.id,
          tokenDigest: accountDigest(token),
          createdAt: now(),
          expiresAt: new Date(now().getTime() + ACCOUNT_LINK_MS),
        });
        await event(tx, 'account.reset-issued', user.id);
        return token;
      }
      if (state.bootstrapCompletedAt !== null) return null;
      await tx
        .update(accountTokens)
        .set({ revokedAt: now() })
        .where(
          and(
            isNull(accountTokens.consumedAt),
            isNull(accountTokens.revokedAt),
            inArray(accountTokens.purpose, CLAIM_TOKEN_PURPOSES),
          ),
        );
      const token = accountTokenValue();
      await tx.insert(accountTokens).values({
        purpose: request.purpose,
        tokenDigest: accountDigest(token),
        createdAt: now(),
        expiresAt: new Date(now().getTime() + ACCOUNT_LINK_MS),
      });
      return token;
    });
  }

  async function bootstrap(input: unknown): Promise<boolean> {
    const parsed = bootstrapAccountSchema.safeParse(input);
    if (!parsed.success) return false;
    const { token, email, password, address } = parsed.data;
    const reservation = await limiter.reserve('bootstrap', email, address);
    if (reservation === null) return false;
    const [candidate] = await db
      .select()
      .from(accountTokens)
      .where(
        and(
          eq(accountTokens.tokenDigest, accountDigest(token)),
          inArray(accountTokens.purpose, CLAIM_TOKEN_PURPOSES),
          isNull(accountTokens.consumedAt),
          isNull(accountTokens.revokedAt),
          gt(accountTokens.expiresAt, now()),
        ),
      );
    if (candidate === undefined) return false;
    const passwordHash = await passwords.hash(password);
    const created = await db.transaction(async (tx) => {
      const state = await lockBootstrap(tx);
      if (state.bootstrapCompletedAt !== null) return false;
      const [claim] = await tx
        .select()
        .from(accountTokens)
        .where(
          and(
            eq(accountTokens.tokenDigest, accountDigest(token)),
            inArray(accountTokens.purpose, CLAIM_TOKEN_PURPOSES),
            isNull(accountTokens.consumedAt),
            isNull(accountTokens.revokedAt),
            gt(accountTokens.expiresAt, now()),
          ),
        )
        .for('update');
      if (claim === undefined) return false;
      const [user] = await tx
        .insert(users)
        .values({
          email,
          passwordHash,
          superAdmin: true,
          passwordChangedAt: now(),
          createdAt: now(),
        })
        .returning({ id: users.id });
      if (user === undefined) throw new Error('Account was not created');
      await tx.insert(memberships).values({
        userId: user.id,
        workspaceId: DEFAULT_WORKSPACE_ID,
        role: 'owner',
        createdAt: now(),
      });
      await tx
        .update(accountTokens)
        .set({ consumedAt: now() })
        .where(eq(accountTokens.id, claim.id));
      await tx
        .update(adminState)
        .set({ bootstrapCompletedAt: now() })
        .where(eq(adminState.id, SETTINGS_ROW_ID));
      await event(tx, 'account.bootstrap', user.id);
      return true;
    });
    if (created) await limiter.release(reservation);
    return created;
  }

  async function login(input: unknown): Promise<AccountSession | null> {
    const parsed = accountLoginSchema.safeParse(input);
    if (!parsed.success) return null;
    const { email, password, address } = parsed.data;
    const reservation = await limiter.reserve('login', email, address);
    if (reservation === null) return null;
    const [candidate] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`);
    dummyHash ??= passwords
      .hash(accountTokenValue())
      .catch((error: unknown) => {
        dummyHash = undefined;
        throw error;
      });
    const dummy = await dummyHash;
    const valid = await passwords.verify(
      password,
      candidate?.passwordHash ?? dummy,
    );
    if (!valid || candidate === undefined) return null;
    const signed = await db.transaction(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, candidate.id))
        .for('update');
      if (
        user?.disabledAt !== null ||
        user.passwordHash !== candidate.passwordHash ||
        (!tenancyEnabled() && !user.superAdmin)
      )
        return null;
      const token = accountTokenValue();
      const expiresAt = new Date(now().getTime() + ACCOUNT_SESSION_MS);
      await tx.insert(sessions).values({
        tokenDigest: accountDigest(token),
        userId: user.id,
        createdAt: now(),
        expiresAt,
      });
      await event(tx, 'account.login', user.id);
      return { token, expiresAt };
    });
    if (signed !== null) await limiter.release(reservation);
    return signed;
  }

  async function resolve(
    token: string,
    connection: Db | DbTransaction = db,
  ): Promise<SessionPrincipal | null> {
    if (!opaqueTokenSchema.safeParse(token).success) return null;
    const [row] = await connection
      .select({
        sessionId: sessions.id,
        userId: users.id,
        superAdmin: users.superAdmin,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.tokenDigest, accountDigest(token)),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, now()),
          isNull(users.disabledAt),
        ),
      );
    return row === undefined ? null : { kind: 'session', ...row };
  }

  async function logout(token: string): Promise<void> {
    if (!opaqueTokenSchema.safeParse(token).success) return;
    await db
      .update(sessions)
      .set({ revokedAt: now() })
      .where(eq(sessions.tokenDigest, accountDigest(token)));
  }

  async function sessionUser(tx: DbTransaction, token: string) {
    const actor = await resolve(token, tx);
    if (actor === null) return null;
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, actor.userId))
      .for('update');
    return user?.disabledAt === null && (await resolve(token, tx)) !== null
      ? user
      : null;
  }

  async function confirmPassword(
    token: string,
    password: string,
    address: string | null = null,
    transaction?: DbTransaction,
  ): Promise<boolean> {
    const connection = transaction ?? db;
    const actor = await resolve(token, connection);
    if (actor === null) return false;
    const reservation = await limiter.reserve('step-up', actor.userId, address);
    if (reservation === null) return false;
    const [user] = await connection
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, actor.userId));
    const valid =
      user !== undefined &&
      (await passwords.verify(password, user.passwordHash)) &&
      (await resolve(token, connection)) !== null;
    if (valid) await limiter.release(reservation);
    return valid;
  }

  async function proveStepUp(
    token: string,
    password: string,
    address: string | null = null,
  ): Promise<StepUpProof | null> {
    const actor = await resolve(token);
    if (actor === null) return null;
    const reservation = await limiter.reserve('step-up', actor.userId, address);
    if (reservation === null) return null;
    const [user] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, actor.userId));
    if (
      user === undefined ||
      !(await passwords.verify(password, user.passwordHash))
    )
      return null;
    await limiter.release(reservation);
    return { userId: actor.userId, passwordHash: user.passwordHash };
  }

  async function stepUpHolds(
    token: string,
    proof: StepUpProof,
    connection: Db | DbTransaction,
  ): Promise<SessionPrincipal | null> {
    const actor = await resolve(token, connection);
    if (actor?.userId !== proof.userId) return null;
    const [user] = await connection
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, actor.userId));
    return user?.passwordHash === proof.passwordHash ? actor : null;
  }

  async function changePassword(
    token: string,
    currentPassword: unknown,
    password: unknown,
    address: string | null = null,
  ): Promise<boolean> {
    const parsed = accountChangeSchema.safeParse({ currentPassword, password });
    if (!parsed.success) return false;
    const actor = await resolve(token);
    if (actor === null) return false;
    const reservation = await limiter.reserve('step-up', actor.userId, address);
    if (reservation === null) return false;
    const [candidate] = await db
      .select()
      .from(users)
      .where(eq(users.id, actor.userId));
    if (
      candidate === undefined ||
      !(await passwords.verify(
        parsed.data.currentPassword,
        candidate.passwordHash,
      ))
    )
      return false;
    const passwordHash = await passwords.hash(parsed.data.password);
    const changed = await db.transaction(async (tx) => {
      const user = await sessionUser(tx, token);
      if (user?.passwordHash !== candidate.passwordHash) return false;
      await tx
        .update(users)
        .set({
          passwordHash,
          passwordChangedAt: now(),
        })
        .where(eq(users.id, user.id));
      await tx
        .update(sessions)
        .set({ revokedAt: now() })
        .where(eq(sessions.userId, user.id));
      await tx
        .update(accountTokens)
        .set({ revokedAt: now() })
        .where(
          and(
            eq(accountTokens.userId, user.id),
            isNull(accountTokens.consumedAt),
            isNull(accountTokens.revokedAt),
          ),
        );
      await event(tx, 'account.password-change', user.id);
      return true;
    });
    if (changed) await limiter.release(reservation);
    return changed;
  }

  async function logoutEverywhere(token: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const user = await sessionUser(tx, token);
      if (user === null) return false;
      await tx
        .update(sessions)
        .set({ revokedAt: now() })
        .where(eq(sessions.userId, user.id));
      await event(tx, 'account.logout-everywhere', user.id);
      return true;
    });
  }

  async function resetPassword(input: unknown): Promise<boolean> {
    const parsed = resetAccountSchema.safeParse(input);
    if (!parsed.success) return false;
    const { token, password, address } = parsed.data;
    const reservation = await limiter.reserve(
      'reset',
      accountDigest(token),
      address,
    );
    if (reservation === null) return false;
    const [target] = await db
      .select({ userId: accountTokens.userId })
      .from(accountTokens)
      .where(
        and(
          eq(accountTokens.tokenDigest, accountDigest(token)),
          eq(accountTokens.purpose, 'password-reset'),
          isNull(accountTokens.consumedAt),
          isNull(accountTokens.revokedAt),
          gt(accountTokens.expiresAt, now()),
        ),
      );
    if (target?.userId === null || target?.userId === undefined) return false;
    const { userId } = target;
    const passwordHash = await passwords.hash(password);
    const changed = await db.transaction(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      if (user?.disabledAt !== null) return null;
      const [reset] = await tx
        .select()
        .from(accountTokens)
        .where(
          and(
            eq(accountTokens.tokenDigest, accountDigest(token)),
            eq(accountTokens.purpose, 'password-reset'),
            eq(accountTokens.userId, user.id),
            isNull(accountTokens.revokedAt),
            isNull(accountTokens.consumedAt),
            gt(accountTokens.expiresAt, now()),
          ),
        )
        .for('update');
      if (reset === undefined) return null;
      await replacePassword(tx, user.id, passwordHash, reset.id);
      await event(tx, 'account.password-reset', user.id);
      return user;
    });
    if (changed === null) return false;
    await afterPasswordChange(reservation, changed);
    return true;
  }

  async function requestReset(input: unknown): Promise<void> {
    const parsed = accountEmailRequestSchema.safeParse(input);
    if (!parsed.success) return;
    const { email, address } = parsed.data;
    if ((await limiter.reserve('reset-request', email, address)) === null)
      return;
    await db.transaction((tx) =>
      queueResetMail(tx, {
        email,
        userId: null,
        requestedBy: null,
        now: now(),
      }),
    );
  }

  async function recover(input: unknown): Promise<boolean> {
    const parsed = recoverAccountSchema.safeParse(input);
    if (!parsed.success) return false;
    const { token, email, password, address } = parsed.data;
    const digest = accountDigest(token);
    const reservation = await limiter.reserve('recover', digest, address);
    if (reservation === null) return false;
    const live = () =>
      and(
        eq(accountTokens.tokenDigest, digest),
        eq(accountTokens.purpose, RECOVERY_PURPOSE),
        isNull(accountTokens.consumedAt),
        isNull(accountTokens.revokedAt),
        gt(accountTokens.expiresAt, now()),
      );
    const [candidate] = await db
      .select({ id: accountTokens.id })
      .from(accountTokens)
      .where(live());
    if (candidate === undefined) return false;
    const passwordHash = await passwords.hash(password);
    const recovered = await db.transaction(async (tx) => {
      await lockBootstrap(tx);
      const [user] = await tx
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`)
        .for('update');
      if (user?.disabledAt !== null || !user.superAdmin) return null;
      const [grant] = await tx
        .select({ id: accountTokens.id })
        .from(accountTokens)
        .where(live())
        .for('update');
      if (grant === undefined) return null;
      await replacePassword(tx, user.id, passwordHash, grant.id);
      await event(tx, 'account.recovered', user.id, null);
      return user;
    });
    if (recovered === null) return false;
    await afterPasswordChange(reservation, recovered);
    return true;
  }

  async function unlockAccount(input: unknown): Promise<boolean> {
    const parsed = accountEmailRequestSchema.safeParse(input);
    if (!parsed.success) return false;
    const { email, address } = parsed.data;
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`);
    await limiter.unlock('login', email, address);
    await limiter.unlock('bootstrap', email, address);
    await limiter.unlock('reset', null, address);
    if (user !== undefined) await limiter.unlock('step-up', user.id, address);
    return true;
  }

  return {
    issueToken,
    recover,
    requestReset,
    unlockAccount,
    bootstrap,
    login,
    resolve,
    logout,
    confirmPassword,
    proveStepUp,
    stepUpHolds,
    changePassword,
    logoutEverywhere,
    resetPassword,
  };
}
