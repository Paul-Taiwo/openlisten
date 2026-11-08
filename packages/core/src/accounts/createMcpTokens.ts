import { randomBytes } from 'node:crypto';

import { and, asc, count, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';

import {
  MCP_MAX_WORKSPACE_TOKENS,
  MCP_TOKEN_BYTES,
  MCP_TOKEN_ISSUED,
  MCP_TOKEN_CREATE_FAILED,
  MCP_TOKEN_LAST_USED_MS,
  MCP_TOKEN_LOCK_PREFIX,
  MCP_TOKEN_PREFIX,
  MCP_TOKEN_REVOKED,
  MCP_TOKEN_TARGET,
  MEMBERS_LOCK_PREFIX,
  MINUTES_PER_DAY,
  MS_PER_SECOND,
  SECONDS_PER_MINUTE,
} from '../constants.ts';
import { mcpTokens, securityEvents, users } from '../db/schema.ts';
import { mcpTokenScopesSchema, mcpTokenValueSchema } from '../schemas.ts';
import { touchWorkspace } from '../plans/touchWorkspace.ts';
import { adminConfig } from '../settings/adminConfig.ts';
import type {
  DbTransaction,
  Db,
  McpPrincipal,
  McpScope,
  McpTokenIssueOutcome,
  McpTokenGrant,
  McpTokenRevocation,
  McpTokenMetadata,
  McpTokenRevokeOutcome,
  McpTokensOptions,
  StepUpProof,
} from '../types.ts';
import { accountDigest } from './accountDigest.ts';
import { authorizeWorkspace } from './authorizeWorkspace.ts';
import { createAccounts } from './createAccounts.ts';
import { roleAllows } from './roleAllows.ts';

export function createMcpTokens(options: McpTokensOptions) {
  const { db, now, env } = options;
  const accounts = createAccounts(options);
  const metadata = {
    id: mcpTokens.id,
    workspaceId: mcpTokens.workspaceId,
    createdBy: mcpTokens.createdBy,
    name: mcpTokens.name,
    scopes: mcpTokens.scopes,
    createdAt: mcpTokens.createdAt,
    expiresAt: mcpTokens.expiresAt,
    lastUsedAt: mcpTokens.lastUsedAt,
    revokedAt: mcpTokens.revokedAt,
  };

  async function lock(tx: DbTransaction, workspaceId: string) {
    for (const prefix of [MEMBERS_LOCK_PREFIX, MCP_TOKEN_LOCK_PREFIX])
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${prefix + workspaceId}, 0))`,
      );
  }

  async function issue(
    session: string,
    request: McpTokenGrant,
    proof: StepUpProof | null,
    superAdminOnly: boolean,
  ): Promise<McpTokenIssueOutcome> {
    if (proof === null) return { status: 'password' };
    return db.transaction(async (tx) => {
      await lock(tx, request.workspaceId);
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, proof.userId))
        .for('share');
      const actor = await accounts.stepUpHolds(session, proof, tx);
      if (actor === null) return { status: 'password' };
      if (superAdminOnly && !actor.superAdmin) return { status: 'refused' };
      const scope = await authorizeWorkspace(
        tx,
        actor,
        request.workspaceId,
        'issue-mcp',
        now(),
      );
      if (
        scope === null ||
        request.scopes.some((capability) => !roleAllows(scope.role, capability))
      )
        return { status: 'refused' };
      if ((await adminConfig(tx, env)).status !== 'ok')
        return { status: 'unavailable' };
      const at = now();
      const [live] = await tx
        .select({ total: count() })
        .from(mcpTokens)
        .where(
          and(
            eq(mcpTokens.workspaceId, request.workspaceId),
            isNull(mcpTokens.revokedAt),
            gt(mcpTokens.expiresAt, at),
          ),
        );
      if ((live?.total ?? 0) >= MCP_MAX_WORKSPACE_TOKENS)
        return { status: 'limit' };
      const token =
        MCP_TOKEN_PREFIX + randomBytes(MCP_TOKEN_BYTES).toString('base64url');
      const [created] = await tx
        .insert(mcpTokens)
        .values({
          workspaceId: request.workspaceId,
          createdBy: actor.userId,
          name: request.name,
          scopes: request.scopes,
          tokenDigest: accountDigest(token),
          createdAt: at,
          expiresAt: new Date(
            at.getTime() +
              request.lifetimeDays *
                MINUTES_PER_DAY *
                SECONDS_PER_MINUTE *
                MS_PER_SECOND,
          ),
        })
        .returning(metadata);
      if (created === undefined) throw new Error(MCP_TOKEN_CREATE_FAILED);
      await tx.insert(securityEvents).values({
        at,
        actorUserId: actor.userId,
        workspaceId: request.workspaceId,
        operation: MCP_TOKEN_ISSUED,
        result: 'ok',
        targetType: MCP_TOKEN_TARGET,
        targetId: created.id,
      });
      return { status: 'issued', token, metadata: created };
    });
  }

  async function list(
    session: string,
    workspaceId: string,
  ): Promise<McpTokenMetadata[] | null> {
    const actor = await accounts.resolve(session);
    if (
      actor === null ||
      (await authorizeWorkspace(db, actor, workspaceId, 'issue-mcp', now())) ===
        null
    )
      return null;
    return db
      .select(metadata)
      .from(mcpTokens)
      .where(eq(mcpTokens.workspaceId, workspaceId))
      .orderBy(asc(mcpTokens.createdAt), asc(mcpTokens.id));
  }

  async function revoke(
    session: string,
    input: McpTokenRevocation,
  ): Promise<McpTokenRevokeOutcome> {
    const { workspaceId, tokenId } = input;
    return db.transaction(async (tx) => {
      await lock(tx, workspaceId);
      const actor = await accounts.resolve(session, tx);
      if (
        actor === null ||
        (await authorizeWorkspace(
          tx,
          actor,
          workspaceId,
          'issue-mcp',
          now(),
        )) === null
      )
        return 'refused';
      const [found] = await tx
        .select(metadata)
        .from(mcpTokens)
        .where(
          and(
            eq(mcpTokens.id, tokenId),
            eq(mcpTokens.workspaceId, workspaceId),
          ),
        );
      if (found === undefined) return 'missing';
      if (found.revokedAt !== null) return 'ok';
      const at = now();
      await tx
        .update(mcpTokens)
        .set({ revokedAt: at })
        .where(
          and(
            eq(mcpTokens.id, tokenId),
            eq(mcpTokens.workspaceId, workspaceId),
          ),
        );
      await tx.insert(securityEvents).values({
        at,
        actorUserId: actor.userId,
        workspaceId,
        operation: MCP_TOKEN_REVOKED,
        result: 'ok',
        targetType: MCP_TOKEN_TARGET,
        targetId: tokenId,
      });
      return 'ok';
    });
  }

  async function resolve(
    token: string,
    connection: Db | DbTransaction = db,
  ): Promise<McpPrincipal | null> {
    if (!mcpTokenValueSchema.safeParse(token).success) return null;
    const at = now();
    const [row] = await connection
      .select({
        id: mcpTokens.id,
        userId: mcpTokens.createdBy,
        workspaceId: mcpTokens.workspaceId,
        scopes: mcpTokens.scopes,
      })
      .from(mcpTokens)
      .innerJoin(users, eq(users.id, mcpTokens.createdBy))
      .where(
        and(
          eq(mcpTokens.tokenDigest, accountDigest(token)),
          isNull(mcpTokens.revokedAt),
          gt(mcpTokens.expiresAt, at),
          isNull(users.disabledAt),
        ),
      );
    if (row === undefined) return null;
    const scopes = mcpTokenScopesSchema.safeParse(row.scopes);
    if (!scopes.success) return null;
    const principal: McpPrincipal = {
      kind: 'mcp',
      tokenId: row.id,
      userId: row.userId,
      workspaceId: row.workspaceId,
      scopes: scopes.data,
    };
    const allowed: McpScope[] = [];
    for (const capability of scopes.data)
      if (
        await authorizeWorkspace(
          connection,
          principal,
          row.workspaceId,
          capability,
          at,
        )
      )
        allowed.push(capability);
    if (allowed.length === 0) return null;
    return { ...principal, scopes: allowed };
  }

  async function touch(principal: McpPrincipal): Promise<void> {
    const at = now();
    await db
      .update(mcpTokens)
      .set({ lastUsedAt: at })
      .where(
        and(
          eq(mcpTokens.id, principal.tokenId),
          eq(mcpTokens.createdBy, principal.userId),
          eq(mcpTokens.workspaceId, principal.workspaceId),
          isNull(mcpTokens.revokedAt),
          gt(mcpTokens.expiresAt, at),
          or(
            isNull(mcpTokens.lastUsedAt),
            lt(
              mcpTokens.lastUsedAt,
              new Date(at.getTime() - MCP_TOKEN_LAST_USED_MS),
            ),
          ),
        ),
      );
    await touchWorkspace(db, principal.workspaceId, at);
  }

  return {
    issue: (session: string, input: McpTokenGrant, proof: StepUpProof | null) =>
      issue(session, input, proof, false),
    issueSuperAdmin: (
      session: string,
      input: McpTokenGrant,
      proof: StepUpProof | null,
    ) => issue(session, input, proof, true),
    list,
    revoke,
    resolve,
    touch,
  };
}
