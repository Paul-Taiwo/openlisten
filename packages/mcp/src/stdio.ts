import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  bootstrapConfigEnv,
  createDb,
  createLogger,
  createRedis,
  FAILURE_EXIT_CODE,
  loadBootstrapConfigFile,
  readProtectedFile,
  RETIRED_ENV_NOTICE,
  safeErrorDiagnostic,
} from '@openlisten/core';
import {
  connectedLinearTransport,
  createManualLinearIssue,
  refreshLinearGrant,
} from '@openlisten/outputs';

import {
  MCP_TOKEN_FILE_BYTES,
  MCP_STDIO_REFUSED,
  MCP_STDIO_READY,
  MCP_SHUTDOWN_FAILED,
  MCP_NAMESPACE,
} from './constants.ts';
import { createMcpServer } from './server/createMcpServer.ts';
import { createMcpAuthenticator } from './server/createMcpAuthenticator.ts';

const logger = createLogger({
  name: MCP_NAMESPACE,
  destination: process.stderr,
});
async function main() {
  const { values } = parseArgs({
    options: {
      'token-file': { type: 'string' },
      'infra-env': {
        type: 'string',
        default: fileURLToPath(new URL('../../../.env', import.meta.url)),
      },
    },
    strict: true,
    allowPositionals: false,
  });
  const loaded = await loadBootstrapConfigFile(
    values['infra-env'],
    process.env,
  );
  if (loaded.status !== 'ok') {
    logger.error({ reason: 'infrastructure' }, MCP_STDIO_REFUSED);
    process.exitCode = FAILURE_EXIT_CODE;
    return;
  }
  const { config, retiredKeys } = loaded;
  logger.level = config.LOG_LEVEL;
  if (retiredKeys.length > 0)
    logger.warn({ keys: retiredKeys }, RETIRED_ENV_NOTICE);
  const token =
    values['token-file'] === undefined
      ? null
      : await readProtectedFile(
          values['token-file'],
          MCP_TOKEN_FILE_BYTES,
          logger,
        );
  if (token === null) {
    logger.error({ reason: 'token-file' }, MCP_STDIO_REFUSED);
    process.exitCode = FAILURE_EXIT_CODE;
    return;
  }
  const db = createDb(config.DATABASE_URL);
  const redis = createRedis(config.REDIS_URL);
  const env = bootstrapConfigEnv(config);
  const authenticateToken = createMcpAuthenticator(
    { db, redis, env, namespace: MCP_NAMESPACE, now: () => new Date() },
    logger,
  );
  let connected = false;
  try {
    if ((await authenticateToken(token)) === null) {
      logger.error({ reason: 'credential' }, MCP_STDIO_REFUSED);
      process.exitCode = FAILURE_EXIT_CODE;
      return;
    }
    const server = createMcpServer({
      db,
      config,
      env,
      logger,
      createLinearIssue: createManualLinearIssue,
      connectedLinearTransport,
      refreshLinearGrant,
      now: () => new Date(),
      authenticate: (transaction) => authenticateToken(token, transaction),
    });
    let closing = false;
    const close = async () => {
      if (closing) return;
      closing = true;
      try {
        await server.close();
      } finally {
        redis.disconnect();
        await db.$client.end();
      }
    };
    const shutdown = () => {
      void close().catch((error: unknown) => {
        logger.error(safeErrorDiagnostic(error), MCP_SHUTDOWN_FAILED);
      });
    };
    server.server.onclose = shutdown;
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    process.stdin.once('end', shutdown);
    process.stdin.once('close', shutdown);
    await server.connect(new StdioServerTransport());
    connected = true;
    logger.info(MCP_STDIO_READY);
  } finally {
    if (!connected) {
      redis.disconnect();
      await db.$client.end();
    }
  }
}
await main().catch((error: unknown) => {
  logger.error(safeErrorDiagnostic(error), MCP_STDIO_REFUSED);
  process.exitCode = FAILURE_EXIT_CODE;
});
