import { createDb, createLogger, loadBootstrapConfig } from '@openlisten/core';
import { createLinearIssue } from '@openlisten/outputs';

import { MCP_PATH, MCP_TOKEN_MIN_LENGTH } from './constants.ts';
import { mcpTokenSchema } from './schemas.ts';
import { createHttpServer } from './http/createHttpServer.ts';

const config = loadBootstrapConfig();
const logger = createLogger({
  name: 'mcp',
  level: config.LOG_LEVEL,
  format: config.LOG_FORMAT,
});
const token = mcpTokenSchema.safeParse(config.MCP_BEARER_TOKEN);
if (!token.success) {
  logger.fatal(
    `Set MCP_BEARER_TOKEN to at least ${String(MCP_TOKEN_MIN_LENGTH)} characters to serve MCP over HTTP`,
  );
  process.exit(1);
}
const db = createDb(config.DATABASE_URL);
createHttpServer(
  {
    db,
    config,
    env: process.env,
    logger,
    createLinearIssue,
    now: () => new Date(),
  },
  token.data,
).listen(config.MCP_PORT, config.MCP_HOST, () => {
  logger.info(
    {
      url: `http://${config.MCP_HOST}:${String(config.MCP_PORT)}${MCP_PATH}`,
    },
    'MCP server ready over HTTP',
  );
});
