import 'server-only';

import {
  MCP_SCOPES,
  MCP_TOKEN_LISTED,
  safeErrorDiagnostic,
  MCP_TOKEN_DEFAULT_DAYS,
  MCP_TOKEN_LIFETIMES,
  MCP_TOKEN_NAME_MAX,
  schema,
  tenancyEnabled,
} from '@openlisten/core';
import { inArray } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';

import {
  MCP_TOKEN_ACTION_FAILED_LOG,
  MCP_TOKENS_UNAVAILABLE,
  SESSION_COOKIE,
} from '../../constants.ts';
import { currentActor } from '../../auth/currentActor.ts';
import { workspaceIdSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import { serverMcpTokens } from '../../server/serverMcpTokens.ts';
import type { McpTokensData } from '../../types.ts';
import { mcpTokenView } from '../mcpTokenView.ts';

export async function getMcpTokens(
  workspaceId: string,
): Promise<McpTokensData> {
  const parsed = workspaceIdSchema.safeParse(workspaceId);
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!parsed.success || session === undefined) notFound();
  const actor = await currentActor();
  const data = await (async () => {
    try {
      const tokens = await serverMcpTokens().list(session, parsed.data);
      if (tokens === null) return null;
      const creators =
        tokens.length === 0
          ? []
          : await serverDb()
              .select({ id: schema.users.id, email: schema.users.email })
              .from(schema.users)
              .where(
                inArray(schema.users.id, [
                  ...new Set(tokens.map((token) => token.createdBy)),
                ]),
              );
      const emails = new Map(
        creators.map((creator) => [creator.id, creator.email]),
      );
      return tokens.map((token) => ({
        ...mcpTokenView(token),
        creatorEmail: emails.get(token.createdBy) ?? null,
      }));
    } catch (error) {
      serverLogger().error(
        { operation: MCP_TOKEN_LISTED, ...safeErrorDiagnostic(error) },
        MCP_TOKEN_ACTION_FAILED_LOG,
      );
      throw new Error(MCP_TOKENS_UNAVAILABLE);
    }
  })();
  if (data === null) notFound();
  return {
    workspaceId: parsed.data,
    issuanceEnabled: tenancyEnabled() || actor?.superAdmin === true,
    scopes: MCP_SCOPES,
    lifetimes: MCP_TOKEN_LIFETIMES,
    defaultLifetimeDays: MCP_TOKEN_DEFAULT_DAYS,
    nameMax: MCP_TOKEN_NAME_MAX,
    tokens: data,
  };
}
