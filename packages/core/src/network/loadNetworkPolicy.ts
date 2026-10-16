import { eq, sql } from 'drizzle-orm';

import { SETTINGS_ROW_ID } from '../constants.ts';
import { instanceState, networkExceptions, workspaces } from '../db/schema.ts';
import type { Db, DbTransaction, OutboundScope } from '../types.ts';

const exceptionRows = (scope: OutboundScope) => sql<unknown>`coalesce((
  select json_agg(json_strip_nulls(json_build_object(
    'scope', json_build_object(
      'kind', ${networkExceptions.scope},
      'workspaceId', ${networkExceptions.workspaceId}
    ),
    'scheme', ${networkExceptions.scheme},
    'host', ${networkExceptions.host},
    'port', ${networkExceptions.port},
    'address', ${networkExceptions.address},
    'cidr', ${networkExceptions.cidr},
    'smtpTls', ${networkExceptions.smtpTls}
  )) order by ${networkExceptions.id})
  from ${networkExceptions}
  where ${networkExceptions.scope} = ${scope.kind}
    and ${
      scope.kind === 'workspace'
        ? sql`${networkExceptions.workspaceId} = ${workspaces.id}`
        : sql`${networkExceptions.workspaceId} is null`
    }
), '[]'::json)`;

export async function loadNetworkPolicy(
  db: Db | DbTransaction,
  scope: OutboundScope,
): Promise<unknown> {
  const [row] =
    scope.kind === 'workspace'
      ? await db
          .select({
            active: sql<boolean>`${workspaces.status} = 'active'`,
            generation: workspaces.networkPolicyRevision,
            exceptions: exceptionRows(scope),
          })
          .from(workspaces)
          .where(eq(workspaces.id, scope.workspaceId))
      : await db
          .select({
            active: sql<boolean>`true`,
            generation: instanceState.networkPolicyRevision,
            exceptions: exceptionRows(scope),
          })
          .from(instanceState)
          .where(eq(instanceState.id, SETTINGS_ROW_ID));
  if (row === undefined) throw new Error('The network policy scope is missing');
  if (!row.active) throw new Error('The network policy scope is suspended');
  return { generation: row.generation, exceptions: row.exceptions };
}
