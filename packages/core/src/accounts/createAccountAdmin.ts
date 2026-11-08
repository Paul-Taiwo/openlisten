import { and, eq, isNull } from 'drizzle-orm';

import {
  AUTH_RATE_WINDOW_SECONDS,
  MS_PER_SECOND,
  RESET_PAGE_PATH,
} from '../constants.ts';
import {
  invitations,
  memberships,
  projects,
  securityEvents,
  users,
  workspaces,
} from '../db/schema.ts';
import {
  createWorkspaceSchema,
  reissueOwnerLinkSchema,
  workspacePlanSchema,
} from '../schemas.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import { planLimits } from '../plans/planLimits.ts';
import { lockSettings } from '../settings/lockSettings.ts';
import { readAdminSettings } from '../settings/readAdminSettings.ts';
import { readSystemEmail } from '../settings/readSystemEmail.ts';
import type {
  AccountUser,
  AccountsOptions,
  AdminAccountRequest,
  AdminResetOutcome,
  AdminResetRequest,
  AdminUnlockOutcome,
  CreateWorkspaceOutcome,
  WorkspacePlanOutcome,
  SuperAdminInputRequest,
  ReissueOwnerLinkOutcome,
  DbTransaction,
  SignInStatus,
  SuperAdminOutcome,
  SuperAdminRequest,
} from '../types.ts';
import { accountLinkUrl } from './accountLinkUrl.ts';
import { createAccountLimiter } from './createAccountLimiter.ts';
import { issueOwnerInvitation } from './issueOwnerInvitation.ts';
import { lockRecipient } from './lockRecipient.ts';
import { lockSignups } from './lockSignups.ts';
import { lockSuperAdmins } from './lockSuperAdmins.ts';
import { lockWorkspaceMembers } from './lockWorkspaceMembers.ts';
import { firstOwnerState } from './firstOwnerState.ts';
import { superAdminDemotion } from './superAdminDemotion.ts';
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
      await limiter.clearGlobal();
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

  async function setSuperAdmin(
    request: SuperAdminRequest,
  ): Promise<SuperAdminOutcome> {
    return db.transaction(async (tx): Promise<SuperAdminOutcome> => {
      await lockSuperAdmins(tx);
      const user = await lockTarget(tx, request.targetId);
      if (user === null) return 'missing';
      const actorId = await request.authorize(tx);
      if (actorId === null) return 'password';
      if (user.superAdmin === request.superAdmin) return 'unchanged';
      if (!request.superAdmin) {
        const demotion = await superAdminDemotion(tx, user.id);
        if (demotion !== 'ok') return demotion;
      }
      await tx
        .update(users)
        .set({ superAdmin: request.superAdmin })
        .where(eq(users.id, user.id));
      await audit(
        tx,
        request.superAdmin
          ? 'account.super-admin-granted'
          : 'account.super-admin-revoked',
        actorId,
        user.id,
      );
      return 'ok';
    });
  }

  async function createWorkspace(
    request: SuperAdminInputRequest,
  ): Promise<CreateWorkspaceOutcome> {
    const parsed = createWorkspaceSchema.safeParse(request.input);
    if (!parsed.success) return { status: 'invalid' };
    const { name } = parsed.data;
    return db.transaction(async (tx): Promise<CreateWorkspaceOutcome> => {
      await lockSuperAdmins(tx);
      const actorId = await request.authorize(tx);
      if (actorId === null) return { status: 'password' };
      const [workspace] = await tx
        .insert(workspaces)
        .values({ name })
        .returning({ id: workspaces.id });
      if (workspace === undefined) throw new Error('Workspace was not created');
      await tx.insert(memberships).values({
        userId: actorId,
        workspaceId: workspace.id,
        role: 'owner',
        createdAt: now(),
      });
      await tx.insert(securityEvents).values([
        {
          at: now(),
          actorUserId: actorId,
          workspaceId: workspace.id,
          operation: 'workspace.created',
          result: 'ok',
          targetType: 'workspace',
          targetId: workspace.id,
        },
        {
          at: now(),
          actorUserId: actorId,
          workspaceId: workspace.id,
          operation: 'membership.created',
          result: 'ok',
          targetType: 'user',
          targetId: actorId,
        },
      ]);
      return { status: 'joined', workspaceId: workspace.id };
    });
  }

  async function setWorkspacePlan(
    request: SuperAdminInputRequest,
  ): Promise<WorkspacePlanOutcome> {
    const parsed = workspacePlanSchema.safeParse(request.input);
    if (!parsed.success) return { status: 'invalid' };
    const { workspaceId, plan } = parsed.data;
    return db.transaction(async (tx): Promise<WorkspacePlanOutcome> => {
      await lockSuperAdmins(tx);
      const actorId = await request.authorize(tx);
      if (actorId === null) return { status: 'password' };
      await lockSignups(tx);
      await lockSettings(tx, workspaceId);
      const state = await readAdminSettings(tx);
      if (state.status !== 'ok')
        throw new Error('Admin settings are unreadable');
      const limits = planLimits(plan, state.settings);
      if (limits !== null) {
        const live = await tx
          .select({ keywords: projects.keywords })
          .from(projects)
          .where(
            and(
              eq(projects.workspaceId, workspaceId),
              eq(projects.draft, false),
              isNull(projects.deletedAt),
              eq(projects.sample, false),
            ),
          );
        const keywords = Math.max(0, ...live.map((row) => row.keywords.length));
        if (live.length > limits.maxProjects || keywords > limits.maxKeywords)
          return {
            status: 'over-limit',
            plan,
            projects: live.length,
            keywords,
            limits,
          };
      }
      const [updated] = await tx
        .update(workspaces)
        .set({ plan, pausedAt: null, lastActiveAt: now() })
        .where(eq(workspaces.id, workspaceId))
        .returning({ id: workspaces.id });
      if (updated === undefined) return { status: 'missing' };
      await tx.insert(securityEvents).values({
        at: now(),
        actorUserId: actorId,
        workspaceId,
        operation: `workspace.plan.${plan}`,
        result: 'ok',
        targetType: 'workspace',
        targetId: workspaceId,
      });
      return { status: 'ok' };
    });
  }

  async function reissueOwnerLink(
    request: SuperAdminInputRequest,
  ): Promise<ReissueOwnerLinkOutcome> {
    const parsed = reissueOwnerLinkSchema.safeParse(request.input);
    if (!parsed.success) return { status: 'invalid' };
    const { workspaceId, ownerEmail } = parsed.data;
    return db.transaction(async (tx): Promise<ReissueOwnerLinkOutcome> => {
      await lockSuperAdmins(tx);
      await lockWorkspaceMembers(tx, workspaceId);
      const actorId = await request.authorize(tx);
      if (actorId === null) return { status: 'password' };
      const state = await firstOwnerState(tx, workspaceId);
      if (state !== 'awaiting') return { status: state };
      const revoked = await tx
        .update(invitations)
        .set({ revokedAt: now() })
        .where(
          and(
            eq(invitations.workspaceId, workspaceId),
            eq(invitations.role, 'owner'),
            isNull(invitations.acceptedAt),
            isNull(invitations.revokedAt),
          ),
        )
        .returning({ id: invitations.id });
      const invitation = await issueOwnerInvitation(tx, {
        workspaceId,
        email: ownerEmail,
        issuer: actorId,
        now: now(),
      });
      await tx.insert(securityEvents).values([
        ...revoked.map(({ id }) => ({
          at: now(),
          actorUserId: actorId,
          workspaceId,
          operation: 'invitation.revoked',
          result: 'ok',
          targetType: 'invitation',
          targetId: id,
        })),
        {
          at: now(),
          actorUserId: actorId,
          workspaceId,
          operation: 'invitation.created',
          result: 'ok',
          targetType: 'invitation',
          targetId: invitation.id,
        },
      ]);
      return {
        status: 'issued',
        token: invitation.token,
        expiresAt: invitation.expiresAt,
      };
    });
  }

  return {
    reset,
    unlock,
    signInStatus,
    setSuperAdmin,
    createWorkspace,
    setWorkspacePlan,
    reissueOwnerLink,
  };
}
