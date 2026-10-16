import { randomBytes } from 'node:crypto';

import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';

import {
  ACCOUNT_LINK_MS,
  ACCOUNT_SESSION_MS,
  ACCOUNT_TOKEN_BYTES,
  BOOTSTRAP_LOCK,
  DEFAULT_WORKSPACE_ID,
  CLAIM_TOKEN_PURPOSES,
  SETTINGS_ROW_ID,
} from '../constants.ts';
import {
  accountTokens,
  instanceState,
  memberships,
  securityEvents,
  sessions,
  users,
} from '../db/schema.ts';
import {
  accountLoginSchema,
  accountChangeSchema,
  resetAccountSchema,
  unlockAccountSchema,
  bootstrapAccountSchema,
  issueAccountTokenSchema,
  opaqueTokenSchema,
} from '../schemas.ts';
import type {
  AccountSession,
  AccountsOptions,
  Db,
  DbTransaction,
  SessionPrincipal,
  StepUpProof,
} from '../types.ts';
import { accountDigest } from './accountDigest.ts';
import { createAccountLimiter } from './createAccountLimiter.ts';
import { tenancyEnabled } from './tenancyEnabled.ts';
import { createPasswordHasher } from './createPasswordHasher.ts';

const tokenValue = () => randomBytes(ACCOUNT_TOKEN_BYTES).toString('base64url');

export function createAccounts(
  options: AccountsOptions,
  passwords = createPasswordHasher(),
) {
  const { db, now } = options;
  const limiter = createAccountLimiter(options);
  let dummyHash: Promise<string> | undefined;

  async function bootstrapLock(tx: DbTransaction) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${BOOTSTRAP_LOCK}, 0))`,
    );
    await tx
      .insert(instanceState)
      .values({ id: SETTINGS_ROW_ID })
      .onConflictDoNothing();
    const [state] = await tx
      .select()
      .from(instanceState)
      .where(eq(instanceState.id, SETTINGS_ROW_ID))
      .for('update');
    if (state === undefined) throw new Error('Instance state is missing');
    return state;
  }

  async function event(tx: DbTransaction, operation: string, userId: string) {
    await tx.insert(securityEvents).values({
      at: now(),
      actorUserId: userId,
      operation,
      result: 'ok',
      targetType: 'user',
      targetId: userId,
    });
  }

  async function issueToken(input: unknown): Promise<string | null> {
    const parsed = issueAccountTokenSchema.safeParse(input);
    if (!parsed.success) return null;
    const request = parsed.data;
    return db.transaction(async (tx) => {
      const state = await bootstrapLock(tx);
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
        const token = tokenValue();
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
      const token = tokenValue();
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
      const state = await bootstrapLock(tx);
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
          operator: true,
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
        .update(instanceState)
        .set({ bootstrapCompletedAt: now() })
        .where(eq(instanceState.id, SETTINGS_ROW_ID));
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
    dummyHash ??= passwords.hash(tokenValue()).catch((error: unknown) => {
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
        (!tenancyEnabled() && !user.operator)
      )
        return null;
      const token = tokenValue();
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
        operator: users.operator,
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
      if (user?.disabledAt !== null) return false;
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
      if (reset === undefined) return false;
      await tx
        .update(users)
        .set({
          passwordHash,
          passwordChangedAt: now(),
        })
        .where(eq(users.id, user.id));
      await tx
        .update(accountTokens)
        .set({ consumedAt: now() })
        .where(eq(accountTokens.id, reset.id));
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
      await tx
        .update(sessions)
        .set({ revokedAt: now() })
        .where(eq(sessions.userId, user.id));
      await event(tx, 'account.password-reset', user.id);
      return true;
    });
    if (changed) await limiter.release(reservation);
    return changed;
  }

  async function unlockAccount(input: unknown): Promise<boolean> {
    const parsed = unlockAccountSchema.safeParse(input);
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
