import { createServer, type Server } from 'node:http';

import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

import {
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_INTERNAL_ERROR,
  HTTP_NOT_FOUND,
  HTTP_UNAUTHORIZED,
  MCP_PATH,
} from '../constants.ts';
import { originHeaderSchema, requestPathSchema } from '../schemas.ts';
import { createMcpServer } from '../server/createMcpServer.ts';
import type { McpDeps } from '../types.ts';
import { bearerMatches } from './bearerMatches.ts';

export function createHttpServer(deps: McpDeps, token: string): Server {
  return createServer((req, res) => {
    const reply = (status: number, error: string) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        ...(status === HTTP_UNAUTHORIZED
          ? { 'www-authenticate': 'Bearer' }
          : {}),
      });
      res.end(JSON.stringify({ error }));
    };
    const path = requestPathSchema.safeParse(req.url);
    if (!path.success) {
      reply(HTTP_BAD_REQUEST, 'Bad request target');
      return;
    }
    if (path.data !== MCP_PATH) {
      reply(HTTP_NOT_FOUND, 'Not found');
      return;
    }
    const origin = originHeaderSchema.safeParse(req.headers.origin);
    if (
      !origin.success ||
      (origin.data !== undefined &&
        !deps.config.MCP_ALLOWED_ORIGINS.includes(origin.data))
    ) {
      reply(HTTP_FORBIDDEN, 'Origin not allowed');
      return;
    }
    if (!bearerMatches(req.headers.authorization, token)) {
      reply(HTTP_UNAUTHORIZED, 'Missing or wrong bearer token');
      return;
    }
    const server = createMcpServer(deps);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    server
      .connect(transport)
      .then(() => transport.handleRequest(req, res))
      .catch((error: unknown) => {
        deps.logger.error({ err: error }, 'MCP request failed');
        if (!res.headersSent) reply(HTTP_INTERNAL_ERROR, 'Internal error');
      });
  });
}
