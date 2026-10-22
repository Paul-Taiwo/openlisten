import type { LinearAccess, LinearTransport, OutputOptions } from '../types.ts';
import { linearRequest } from './linearRequest.ts';

export function manualLinearTransport(
  access: LinearAccess,
  options: OutputOptions,
): LinearTransport {
  return {
    teamId: access.teamId,
    send: (operation, issueId, query, variables, schema) =>
      linearRequest(access.authorization, query, variables, schema, options),
  };
}
