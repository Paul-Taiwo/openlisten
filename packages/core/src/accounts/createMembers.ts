import { memberCapability } from './memberCapability.ts';
import { randomBytes } from 'node:crypto';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';

import { ACCOUNT_TOKEN_BYTES, INVITATION_TTL_MS } from '../constants.ts';
import {
  accountMail,
  accountTokens,
  invitations,
  memberships,
  securityEvents,
  users,
  workspaces,
} from '../db/schema.ts';
import {
  acceptInvitationSchema,
  memberChangeSchema,
  opaqueTokenSchema,
} from '../schemas.ts';
import type {
  AccountsOptions,
  Db,
  DbTransaction,
  InvitationAcceptance,
  InvitationInspection,
  MemberChangeResult,
  MembersData,
} from '../types.ts';
import { accountDigest } from './accountDigest.ts';
import { authorizeWorkspace } from './authorizeWorkspace.ts';
import { createAccounts } from './createAccounts.ts';
import { lockRecipient } from './lockRecipient.ts';
import { lockWorkspaceMembers } from './lockWorkspaceMembers.ts';
import { ownerAccepted } from './ownerAccepted.ts';
import { createAccountLimiter } from './createAccountLimiter.ts';
import { createPasswordHasher } from './createPasswordHasher.ts';

export function createMembers(options: AccountsOptions) {
  const { db, now } = options;
  const accounts = createAccounts(options);
  const limiter = createAccountLimiter(options);
  const passwords = createPasswordHasher();

  async function event(
    tx: DbTransaction,
    workspaceId: string,
    actorUserId: string,
    operation: string,
    targetType: string,
    targetId: string,
  ) {
    await tx.insert(securityEvents).values({
      workspaceId,
      actorUserId,
      operation,
      result: 'ok',
      targetType,
      targetId,
      at: now(),
    });
  }
  async function activeOwners(tx: DbTransaction, workspaceId: string) {
    return tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.workspaceId, workspaceId),
          eq(memberships.role, 'owner'),
          isNull(users.disabledAt),
        ),
      );
  }
  async function claimPending(
    tx: DbTransaction,
    userId: string,
    passwordHash: string,
  ) {
    await tx
      .update(users)
      .set({ passwordHash, passwordChangedAt: now(), emailVerifiedAt: now() })
      .where(eq(users.id, userId));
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
      .update(accountMail)
      .set({ state: 'skipped', claimedAt: now(), finishedAt: now() })
      .where(
        and(
          eq(accountMail.userId, userId),
          eq(accountMail.kind, 'verify'),
          eq(accountMail.state, 'pending'),
        ),
      );
  }
  async function list(
    session: string,
    workspaceId: string,
  ): Promise<MembersData | null> {
    const actor = await accounts.resolve(session);
    if (
      actor === null ||
      (await authorizeWorkspace(
        db,
        actor,
        workspaceId,
        'manage-members',
        now(),
      )) === null
    )
      return null;
    const [people, pending] = await Promise.all([
      db
        .select({
          userId: users.id,
          email: users.email,
          role: memberships.role,
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            eq(memberships.workspaceId, workspaceId),
            isNull(users.disabledAt),
          ),
        )
        .orderBy(asc(users.email)),
      db
        .select({
          id: invitations.id,
          email: invitations.email,
          role: invitations.role,
          expiresAt: invitations.expiresAt,
        })
        .from(invitations)
        .innerJoin(
          memberships,
          and(
            eq(memberships.workspaceId, invitations.workspaceId),
            eq(memberships.userId, invitations.invitedBy),
          ),
        )
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            eq(invitations.workspaceId, workspaceId),
            isNull(invitations.acceptedAt),
            isNull(invitations.revokedAt),
            gt(invitations.expiresAt, now()),
            eq(memberships.role, 'owner'),
            isNull(users.disabledAt),
          ),
        )
        .orderBy(asc(invitations.email)),
    ]);
    return { people, pending };
  }
  async function change(
    session: string,
    input: unknown,
  ): Promise<MemberChangeResult> {
    const parsed = memberChangeSchema.safeParse(input);
    if (!parsed.success) return { status: 'invalid' };
    const request = parsed.data;
    const actor = await accounts.resolve(session);
    const capability = memberCapability(request.kind);
    if (
      actor === null ||
      (await authorizeWorkspace(
        db,
        actor,
        request.workspaceId,
        capability,
        now(),
      )) === null
    )
      return { status: 'forbidden' };
    const reservation = await limiter.reserve(
      'step-up',
      actor.userId,
      request.address,
    );
    if (reservation === null) return { status: 'password' };
    const [candidate] = await db
      .select({ hash: users.passwordHash })
      .from(users)
      .where(eq(users.id, actor.userId));
    if (
      candidate === undefined ||
      !(await passwords.verify(request.password, candidate.hash))
    )
      return { status: 'password' };
    const outcome = await db.transaction(
      async (tx): Promise<MemberChangeResult> => {
        await lockWorkspaceMembers(tx, request.workspaceId);
        const fresh = await accounts.resolve(session, tx);
        if (
          fresh?.sessionId !== actor.sessionId ||
          (await authorizeWorkspace(
            tx,
            fresh,
            request.workspaceId,
            capability,
            now(),
          )) === null
        )
          return { status: 'forbidden' };
        const [current] = await tx
          .select({ hash: users.passwordHash })
          .from(users)
          .where(eq(users.id, actor.userId));
        if (current?.hash !== candidate.hash) return { status: 'password' };
        if (request.kind === 'invite') {
          const [already] = await tx
            .select({ id: users.id })
            .from(users)
            .innerJoin(memberships, eq(users.id, memberships.userId))
            .where(
              and(
                eq(memberships.workspaceId, request.workspaceId),
                sql`lower(${users.email}) = ${request.email}`,
              ),
            );
          if (already !== undefined) return { status: 'already-member' };
          const token = randomBytes(ACCOUNT_TOKEN_BYTES).toString('base64url');
          const expiresAt = new Date(now().getTime() + INVITATION_TTL_MS);
          await tx
            .update(invitations)
            .set({ revokedAt: now() })
            .where(
              and(
                eq(invitations.workspaceId, request.workspaceId),
                sql`lower(${invitations.email}) = ${request.email}`,
                isNull(invitations.acceptedAt),
                isNull(invitations.revokedAt),
              ),
            );
          const [issued] = await tx
            .insert(invitations)
            .values({
              workspaceId: request.workspaceId,
              email: request.email,
              role: request.role,
              tokenDigest: accountDigest(token),
              invitedBy: actor.userId,
              createdAt: now(),
              expiresAt,
            })
            .returning({ id: invitations.id });
          if (issued === undefined)
            throw new Error('Invitation was not created');
          await event(
            tx,
            request.workspaceId,
            actor.userId,
            'invitation.created',
            'invitation',
            issued.id,
          );
          return { status: 'invited', token, expiresAt };
        }
        if (request.kind === 'revoke') {
          const [revoked] = await tx
            .update(invitations)
            .set({ revokedAt: now() })
            .where(
              and(
                eq(invitations.id, request.invitationId),
                eq(invitations.workspaceId, request.workspaceId),
                isNull(invitations.acceptedAt),
                isNull(invitations.revokedAt),
              ),
            )
            .returning({ id: invitations.id });
          if (revoked === undefined) return { status: 'invalid' };
          await event(
            tx,
            request.workspaceId,
            actor.userId,
            'invitation.revoked',
            'invitation',
            revoked.id,
          );
          return { status: 'ok' };
        }
        const userId = request.kind === 'leave' ? actor.userId : request.userId;
        const [target] = await tx
          .select({ role: memberships.role })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(
            and(
              eq(memberships.workspaceId, request.workspaceId),
              eq(memberships.userId, userId),
              isNull(users.disabledAt),
            ),
          );
        if (target === undefined) return { status: 'invalid' };
        if (request.kind === 'transfer') {
          if (userId === actor.userId) return { status: 'invalid' };
          await tx
            .update(memberships)
            .set({ role: 'owner' })
            .where(
              and(
                eq(memberships.workspaceId, request.workspaceId),
                eq(memberships.userId, userId),
              ),
            );
          await tx
            .update(memberships)
            .set({ role: 'admin' })
            .where(
              and(
                eq(memberships.workspaceId, request.workspaceId),
                eq(memberships.userId, actor.userId),
              ),
            );
        } else {
          if (
            target.role === 'owner' &&
            (await activeOwners(tx, request.workspaceId)).length <= 1
          )
            return { status: 'last-owner' };
          const where = and(
            eq(memberships.workspaceId, request.workspaceId),
            eq(memberships.userId, userId),
          );
          if (request.kind === 'role')
            await tx
              .update(memberships)
              .set({ role: request.role })
              .where(where);
          else await tx.delete(memberships).where(where);
        }
        await event(
          tx,
          request.workspaceId,
          actor.userId,
          `membership.${request.kind}`,
          'user',
          userId,
        );
        return { status: 'ok' };
      },
    );
    if (outcome.status !== 'password') await limiter.release(reservation);
    return outcome;
  }
  async function firstOwnerOpen(
    tx: Db | DbTransaction,
    workspaceId: string,
    issuer: string,
  ) {
    const [liveIssuer] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, issuer),
          eq(users.superAdmin, true),
          isNull(users.disabledAt),
        ),
      );
    if (liveIssuer === undefined) return false;
    const [owner] = await tx
      .select({ id: memberships.userId })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.workspaceId, workspaceId),
          eq(memberships.role, 'owner'),
          isNull(users.disabledAt),
        ),
      );
    if (owner !== undefined) return false;
    return !(await ownerAccepted(tx, workspaceId));
  }
  async function invitation(token: string, tx: Db | DbTransaction = db) {
    const [row] = await tx
      .select({
        id: invitations.id,
        workspaceId: invitations.workspaceId,
        workspaceName: workspaces.name,
        email: invitations.email,
        role: invitations.role,
        invitedBy: invitations.invitedBy,
      })
      .from(invitations)
      .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
      .where(
        and(
          eq(invitations.tokenDigest, accountDigest(token)),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt),
          gt(invitations.expiresAt, now()),
          eq(workspaces.status, 'active'),
        ),
      );
    if (row === undefined || row.invitedBy === null) return null;
    if (row.role === 'owner')
      return (await firstOwnerOpen(tx, row.workspaceId, row.invitedBy))
        ? row
        : null;
    const [inviter] = await tx
      .select({ role: memberships.role })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.workspaceId, row.workspaceId),
          eq(memberships.userId, row.invitedBy),
          eq(memberships.role, 'owner'),
          isNull(users.disabledAt),
        ),
      );
    return inviter === undefined ? null : row;
  }
  async function inspect(
    token: string,
    session: string | null,
    address: string | null,
  ): Promise<InvitationInspection> {
    if (!opaqueTokenSchema.safeParse(token).success)
      return { status: 'invalid' };
    const reservation = await limiter.reserve(
      'invite-inspect',
      accountDigest(token),
      address,
    );
    if (reservation === null) return { status: 'busy' };
    const row = await invitation(token);
    if (row === null) return { status: 'invalid' };
    const actor = session === null ? null : await accounts.resolve(session);
    if (actor !== null) {
      const [user] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, actor.userId));
      if (user?.email.toLowerCase() !== row.email.toLowerCase()) {
        await limiter.release(reservation);
        return { status: 'wrong-account' };
      }
    }
    await limiter.release(reservation);
    return {
      status: 'ready',
      workspaceName: row.workspaceName,
      email: row.email,
      role: row.role,
      signedIn: actor !== null,
    };
  }
  async function accept(input: unknown): Promise<InvitationAcceptance> {
    const parsed = acceptInvitationSchema.safeParse(input);
    if (!parsed.success) return { status: 'invalid' };
    const request = parsed.data;
    const reservation = await limiter.reserve(
      'invite-accept',
      accountDigest(request.token),
      request.address,
    );
    if (reservation === null) return { status: 'busy' };
    const preliminary = await invitation(request.token);
    if (preliminary === null) return { status: 'invalid' };
    const actor =
      request.session === null ? null : await accounts.resolve(request.session);
    const [existing] = await db
      .select({ id: users.id, emailVerifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(sql`lower(${users.email}) = ${preliminary.email.toLowerCase()}`);
    if (actor !== null && actor.userId !== existing?.id)
      return { status: 'wrong-account' };
    const claimable =
      existing === undefined || existing.emailVerifiedAt === null;
    if (!claimable && actor === null) return { status: 'sign-in' };
    if (claimable && actor === null && request.password === null)
      return { status: 'invalid' };
    const passwordHash =
      claimable && actor === null && request.password !== null
        ? await passwords.hash(request.password)
        : null;
    const outcome = await db.transaction(
      async (tx): Promise<InvitationAcceptance> => {
        await lockWorkspaceMembers(tx, preliminary.workspaceId);
        await lockRecipient(tx, preliminary.email);
        const row = await invitation(request.token, tx);
        if (row === null) return { status: 'invalid' };
        let userId: string;
        if (actor !== null && request.session !== null) {
          const live = await accounts.resolve(request.session, tx);
          if (live?.userId !== actor.userId) return { status: 'wrong-account' };
          const [user] = await tx
            .select({ email: users.email })
            .from(users)
            .where(eq(users.id, live.userId));
          if (user?.email.toLowerCase() !== row.email.toLowerCase())
            return { status: 'wrong-account' };
          ({ userId } = live);
        } else {
          const [user] = await tx
            .select({
              id: users.id,
              emailVerifiedAt: users.emailVerifiedAt,
              disabledAt: users.disabledAt,
            })
            .from(users)
            .where(sql`lower(${users.email}) = ${row.email.toLowerCase()}`)
            .for('update');
          if (
            user !== undefined &&
            (user.emailVerifiedAt !== null || user.disabledAt !== null)
          )
            return { status: 'sign-in' };
          if (passwordHash === null) return { status: 'invalid' };
          if (user === undefined) {
            const [created] = await tx
              .insert(users)
              .values({
                email: row.email,
                passwordHash,
                passwordChangedAt: now(),
                createdAt: now(),
                superAdmin: false,
              })
              .onConflictDoNothing()
              .returning({ id: users.id });
            if (created === undefined) return { status: 'sign-in' };
            userId = created.id;
          } else {
            await claimPending(tx, user.id, passwordHash);
            userId = user.id;
          }
        }
        await tx
          .insert(memberships)
          .values({
            workspaceId: row.workspaceId,
            userId,
            role: row.role,
            createdAt: now(),
          })
          .onConflictDoNothing();
        await tx
          .update(invitations)
          .set({ acceptedAt: now(), acceptedBy: userId })
          .where(eq(invitations.id, row.id));
        await event(
          tx,
          row.workspaceId,
          userId,
          'invitation.accepted',
          'invitation',
          row.id,
        );
        return { status: 'ok' };
      },
    );
    if (outcome.status === 'ok') await limiter.release(reservation);
    return outcome;
  }
  return { list, change, inspect, accept };
}
