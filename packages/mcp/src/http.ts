import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

import {
  bootstrapConfigEnv,
  createDb,
  createLogger,
  createRedis,
  loadBootstrapConfigFile,
  FAILURE_EXIT_CODE,
  RETIRED_ENV_NOTICE,
  safeErrorDiagnostic,
} from '@openlisten/core';
import {
  connectedLinearTransport,
  createManualLinearIssue,
  refreshLinearGrant,
} from '@openlisten/outputs';

import {
  MCP_PATH,
  MCP_NAMESPACE,
  MCP_HTTP_READY,
  MCP_HTTP_FAILED,
  MCP_HTTP_REFUSED,
  MCP_SHUTDOWN_FAILED,
} from './constants.ts';
import { createHttpServer } from './http/createHttpServer.ts';
import { createMcpAuthenticator } from './server/createMcpAuthenticator.ts';

const logger = createLogger({
  name: MCP_NAMESPACE,
  destination: process.stderr,
});
async function main() {
  const { values } = parseArgs({
    options: {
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
    logger.error({ reason: 'infrastructure' }, MCP_HTTP_REFUSED);
    process.exitCode = FAILURE_EXIT_CODE;
    return;
  }
  const { config, retiredKeys } = loaded;
  logger.level = config.LOG_LEVEL;
  if (retiredKeys.length > 0)
    logger.warn({ keys: retiredKeys }, RETIRED_ENV_NOTICE);
  const db = createDb(config.DATABASE_URL);
  const redis = createRedis(config.REDIS_URL);
  const env = bootstrapConfigEnv(config);
  const authenticateToken = createMcpAuthenticator(
    {
      db,
      redis,
      env,
      namespace: MCP_NAMESPACE,
      now: () => new Date(),
    },
    logger,
  );
  const server = createHttpServer({
    db,
    config,
    env,
    logger,
    createLinearIssue: createManualLinearIssue,
    connectedLinearTransport,
    refreshLinearGrant,
    now: () => new Date(),
    resolveToken: authenticateToken,
  });
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    server.close((error) => {
      if (error !== undefined)
        logger.error(safeErrorDiagnostic(error), MCP_SHUTDOWN_FAILED);
      redis.disconnect();
      void db.$client.end().catch((error: unknown) => {
        logger.error(safeErrorDiagnostic(error), MCP_SHUTDOWN_FAILED);
      });
    });
  };
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
  server.on('error', (error) => {
    logger.error(safeErrorDiagnostic(error), MCP_HTTP_FAILED);
    close();
    process.exitCode = FAILURE_EXIT_CODE;
  });
  server.listen(config.MCP_PORT, config.MCP_HOST, () => {
    logger.info({ path: MCP_PATH, port: config.MCP_PORT }, MCP_HTTP_READY);
  });
}
await main().catch((error: unknown) => {
  logger.error(safeErrorDiagnostic(error), MCP_HTTP_REFUSED);
  process.exitCode = FAILURE_EXIT_CODE;
});
