import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createDb, createLogger, loadConfig } from '@openlisten/core';
import { createLinearIssue } from '@openlisten/outputs';

import { createMcpServer } from './server/createMcpServer.ts';

const config = loadConfig();
const logger = createLogger({
  name: 'mcp',
  level: config.LOG_LEVEL,
  destination: process.stderr,
});
const db = createDb(config.DATABASE_URL);
await createMcpServer({
  db,
  config,
  logger,
  createLinearIssue,
  now: () => new Date(),
}).connect(new StdioServerTransport());
logger.info('MCP server ready on stdio');
