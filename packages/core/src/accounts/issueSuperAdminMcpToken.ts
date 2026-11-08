import { constants } from 'node:fs';
import { open, unlink } from 'node:fs/promises';

import {
  MCP_PASSWORD_FILE_BYTES,
  OWNER_ONLY_FILE_MODE,
  MCP_CLI_CLEANUP_FAILED,
  MCP_CLI_REVOKE_FAILED,
  MCP_CLI_FILE_FAILED,
  MCP_CLI_LOGGER_NAME,
} from '../constants.ts';
import { createLogger } from '../logger/createLogger.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import type {
  McpTokensOptions,
  SuperAdminMcpTokenOutcome,
  SuperAdminMcpTokenRequest,
} from '../types.ts';
import { createAccounts } from './createAccounts.ts';
import { createMcpTokens } from './createMcpTokens.ts';
import { readProtectedFile } from './readProtectedFile.ts';

export async function issueSuperAdminMcpToken(
  options: McpTokensOptions,
  input: SuperAdminMcpTokenRequest,
): Promise<SuperAdminMcpTokenOutcome> {
  const logger =
    options.logger ??
    createLogger({ name: MCP_CLI_LOGGER_NAME, destination: process.stderr });
  const { email, passwordFile, outputFile, ...request } = input;
  const password = await readProtectedFile(
    passwordFile,
    MCP_PASSWORD_FILE_BYTES,
    logger,
  );
  if (password === null) return { status: 'failed' };
  const accounts = createAccounts(options);
  const signed = await accounts.login({ email, password, address: null });
  if (signed === null) return { status: 'failed' };
  try {
    const actor = await accounts.resolve(signed.token);
    if (!actor?.superAdmin) return { status: 'failed' };
    const proof = await accounts.proveStepUp(signed.token, password);
    if (proof === null) return { status: 'failed' };
    const output = await open(
      outputFile,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      OWNER_ONLY_FILE_MODE,
    );
    let keepOutput = false;
    try {
      const tokens = createMcpTokens(options);
      const issued = await tokens.issueSuperAdmin(signed.token, request, proof);
      if (issued.status === 'limit') return { status: 'limit' };
      if (issued.status !== 'issued') return { status: 'failed' };
      keepOutput = true;
      try {
        await output.writeFile(`${issued.token}\n`, 'utf8');
        await output.sync();
        await output.close();
      } catch (error) {
        logger.error(safeErrorDiagnostic(error), MCP_CLI_FILE_FAILED);
        await output.truncate(0).catch((cleanupError: unknown) => {
          logger.error(
            safeErrorDiagnostic(cleanupError),
            MCP_CLI_CLEANUP_FAILED,
          );
        });
        const revoked = await tokens
          .revoke(signed.token, {
            workspaceId: request.workspaceId,
            tokenId: issued.metadata.id,
          })
          .then(
            (outcome) => outcome === 'ok',
            (error: unknown) => {
              logger.error(safeErrorDiagnostic(error), MCP_CLI_REVOKE_FAILED);
              return false;
            },
          );
        keepOutput = !revoked;
        return {
          status: 'delivery-failed',
          tokenId: issued.metadata.id,
          revoked,
        };
      }
      return {
        status: 'issued',
        tokenId: issued.metadata.id,
        expiresAt: issued.metadata.expiresAt,
      };
    } finally {
      await output.close().catch((error: unknown) => {
        logger.error(safeErrorDiagnostic(error), MCP_CLI_CLEANUP_FAILED);
      });
      if (!keepOutput)
        await unlink(outputFile).catch((error: unknown) => {
          logger.error(safeErrorDiagnostic(error), MCP_CLI_CLEANUP_FAILED);
        });
    }
  } finally {
    await accounts.logout(signed.token);
  }
}
