import { and, eq, isNull, type SQL } from 'drizzle-orm';

import { networkExceptions } from '../db/schema.ts';
import type { OutboundScope } from '../types.ts';

export function exceptionScopeCondition(scope: OutboundScope): SQL | undefined {
  return scope.kind === 'workspace'
    ? and(
        eq(networkExceptions.scope, 'workspace'),
        eq(networkExceptions.workspaceId, scope.workspaceId),
      )
    : and(
        eq(networkExceptions.scope, 'instance'),
        isNull(networkExceptions.workspaceId),
      );
}
