import {
  createMcpTokens,
  safeErrorDiagnostic,
  type Logger,
  type DbTransaction,
  type McpTokensOptions,
} from '@openlisten/core';

import { MCP_METADATA_WARNING } from '../constants.ts';

export function createMcpAuthenticator(
  options: McpTokensOptions,
  logger: Logger,
) {
  const tokens = createMcpTokens(options);
  return async (token: string, transaction?: DbTransaction) => {
    const principal = await tokens.resolve(token, transaction);
    if (principal !== null && transaction === undefined)
      await tokens.touch(principal).catch((error: unknown) => {
        logger.warn(
          { id: principal.tokenId, ...safeErrorDiagnostic(error) },
          MCP_METADATA_WARNING,
        );
      });
    return principal;
  };
}
