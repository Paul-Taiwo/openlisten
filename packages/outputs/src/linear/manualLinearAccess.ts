import type { LinearAccess, LinearOutputConfig } from '../types.ts';

export function manualLinearAccess(
  output: LinearOutputConfig,
): LinearAccess | null {
  return 'apiKey' in output
    ? { teamId: output.teamId, authorization: output.apiKey }
    : null;
}
