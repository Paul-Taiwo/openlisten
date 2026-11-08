import { parseArgs } from 'node:util';

import { bootstrapConfigEnv } from '../config/bootstrapConfigEnv.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import { issueSuperAdminMcpToken } from '../accounts/issueSuperAdminMcpToken.ts';
import { loadInfraEnv } from '../config/loadInfraEnv.ts';
import {
  ACCOUNT_WEB_NAMESPACE,
  INVALID_ARGS_EXIT_CODE,
  FAILURE_EXIT_CODE,
  MCP_CLI_FAILED,
  MCP_CLI_LOGGER_NAME,
  MCP_CLI_ISSUED,
  MCP_CLI_DELIVERY_FAILED,
  MCP_CLI_LIMIT,
  ROOT_ENV_PATH,
} from '../constants.ts';
import { createDb } from '../db/createDb.ts';
import { createLogger } from '../logger/createLogger.ts';
import { createRedis } from '../queues/createRedis.ts';
import { superAdminMcpTokenSchema } from '../schemas.ts';

const logger = createLogger({
  name: MCP_CLI_LOGGER_NAME,
  destination: process.stderr,
});
let argumentsParsed = false;
try {
  const { values } = parseArgs({
    options: {
      email: { type: 'string' },
      workspace: { type: 'string' },
      name: { type: 'string' },
      scopes: { type: 'string' },
      days: { type: 'string' },
      'password-file': { type: 'string' },
      out: { type: 'string' },
      'infra-env': { type: 'string', default: ROOT_ENV_PATH },
    },
    strict: true,
    allowPositionals: false,
  });
  argumentsParsed = true;
  const input = superAdminMcpTokenSchema.safeParse({
    email: values.email,
    workspaceId: values.workspace,
    name: values.name,
    scopes: values.scopes?.split(','),
    lifetimeDays: values.days === undefined ? undefined : Number(values.days),
    passwordFile: values['password-file'],
    outputFile: values.out,
  });
  if (!input.success) {
    logger.error(MCP_CLI_FAILED);
    process.exitCode = INVALID_ARGS_EXIT_CODE;
  } else {
    const loaded = await loadInfraEnv(values['infra-env'], process.env);
    if (loaded.status !== 'ok') {
      logger.error(MCP_CLI_FAILED);
      process.exitCode = FAILURE_EXIT_CODE;
    } else {
      const { config } = loaded;
      const db = createDb(config.DATABASE_URL);
      const redis = createRedis(config.REDIS_URL);
      try {
        const env = bootstrapConfigEnv(config);
        const outcome = await issueSuperAdminMcpToken(
          {
            db,
            logger,
            redis,
            env,
            now: () => new Date(),
            namespace: `${ACCOUNT_WEB_NAMESPACE}:${config.QUEUE_PREFIX}:mcp-issue`,
          },
          input.data,
        );
        if (outcome.status === 'issued')
          logger.info(
            { id: outcome.tokenId, expiresAt: outcome.expiresAt },
            MCP_CLI_ISSUED,
          );
        else {
          if (outcome.status === 'delivery-failed')
            logger.error(
              { id: outcome.tokenId, revoked: outcome.revoked },
              MCP_CLI_DELIVERY_FAILED,
            );
          else
            logger.error(
              outcome.status === 'limit' ? MCP_CLI_LIMIT : MCP_CLI_FAILED,
            );
          process.exitCode = FAILURE_EXIT_CODE;
        }
      } finally {
        redis.disconnect();
        await db.$client.end();
      }
    }
  }
} catch (error) {
  logger.error(safeErrorDiagnostic(error), MCP_CLI_FAILED);
  process.exitCode = argumentsParsed
    ? FAILURE_EXIT_CODE
    : INVALID_ARGS_EXIT_CODE;
}
