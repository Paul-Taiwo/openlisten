import { CAPABILITY_SCOPES } from '../constants.ts';
import { roleAllows } from './roleAllows.ts';
import { tenancyEnabled } from './tenancyEnabled.ts';
import { and, eq, gt, isNull } from 'drizzle-orm';

import {
  memberships,
  mcpTokens,
  sessions,
  users,
  workspaces,
} from '../db/schema.ts';
import type {
  Capability,
  Db,
  DbTransaction,
  Principal,
  WorkspaceContext,
} from '../types.ts';

export async function authorizeWorkspace(
  db: Db | DbTransaction,
  principal: Principal,
  workspaceId: string,
  capability: Capability,
  now: Date,
): Promise<WorkspaceContext | null> {
  const [membership] = await db
    .select({ role: memberships.role, superAdmin: users.superAdmin })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(
      and(
        eq(memberships.userId, principal.userId),
        eq(memberships.workspaceId, workspaceId),
        isNull(users.disabledAt),
        eq(workspaces.status, 'active'),
      ),
    );
  if (membership === undefined) return null;
  if (principal.kind === 'session') {
    const [session] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.id, principal.sessionId),
          eq(sessions.userId, principal.userId),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, now),
        ),
      );
    if (session === undefined) return null;
  } else {
    if (!tenancyEnabled() && !membership.superAdmin) return null;
    if (principal.workspaceId !== workspaceId) return null;
    const [token] = await db
      .select({ scopes: mcpTokens.scopes })
      .from(mcpTokens)
      .where(
        and(
          eq(mcpTokens.id, principal.tokenId),
          eq(mcpTokens.createdBy, principal.userId),
          eq(mcpTokens.workspaceId, workspaceId),
          isNull(mcpTokens.revokedAt),
          gt(mcpTokens.expiresAt, now),
        ),
      );
    if (token === undefined) return null;
    const scope = CAPABILITY_SCOPES[capability];
    if (scope === undefined || !token.scopes.includes(scope)) return null;
  }
  const { role } = membership;
  return roleAllows(role, capability) ? { principal, workspaceId, role } : null;
}
