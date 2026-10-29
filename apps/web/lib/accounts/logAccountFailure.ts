import 'server-only';

import { safeErrorDiagnostic } from '@openlisten/core';

import { serverLogger } from '../server/serverLogger.ts';

export function logAccountFailure(err: unknown, operation: string): void {
  serverLogger().error(
    { operation, ...safeErrorDiagnostic(err) },
    'Account operation unavailable',
  );
}
