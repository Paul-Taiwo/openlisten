import 'server-only';

import { serverLogger } from '../server/serverLogger.ts';

export function logAccountFailure(err: unknown, operation: string): void {
  serverLogger().error({ err, operation }, 'Account operation unavailable');
}
