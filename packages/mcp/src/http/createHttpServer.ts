import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';

import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  accountDigest,
  safeErrorDiagnostic,
  type DbTransaction,
} from '@openlisten/core';

import {
  HTTP_OK,
  MCP_LOOPBACK_HOSTS,
  MCP_HTTP_METHODS,
  MCP_HTTP_ALLOW,
  MCP_BAD_TARGET,
  MCP_NOT_FOUND,
  MCP_HOST_REFUSED,
  MCP_ORIGIN_REFUSED,
  MCP_METHOD_REFUSED,
  MCP_BEARER_REFUSED,
  MCP_PROTOCOL_REFUSED,
  MCP_REQUEST_FAILED,
  MCP_INTERNAL_ERROR,
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_INTERNAL_ERROR,
  HTTP_METHOD_NOT_ALLOWED,
  HTTP_NOT_FOUND,
  HTTP_TOO_MANY_REQUESTS,
  HTTP_UNAUTHORIZED,
  MCP_MAX_SESSIONS,
  MCP_MAX_TOKEN_SESSIONS,
  MCP_MAX_WORKSPACE_SESSIONS,
  MCP_PATH,
  MCP_REQUEST_TIMEOUT_MS,
  MCP_SESSION_CLOSE_FAILED,
  MCP_SESSION_IDLE_MS,
  MCP_SESSION_REFUSED,
  MCP_SESSION_SWEEP_MS,
} from '../constants.ts';
import {
  bearerHeaderSchema,
  hostHeaderSchema,
  originHeaderSchema,
  requestPathSchema,
  protocolHeaderSchema,
  sessionHeaderSchema,
} from '../schemas.ts';
import { sameMcpPrincipal } from '../server/sameMcpPrincipal.ts';
import { createMcpServer } from '../server/createMcpServer.ts';
import type {
  McpHttpDeps,
  McpHttpSession,
  McpHttpSessionOptions,
} from '../types.ts';

export function createHttpServer(
  deps: McpHttpDeps,
  options: McpHttpSessionOptions = {
    idleMs: MCP_SESSION_IDLE_MS,
    sweepMs: MCP_SESSION_SWEEP_MS,
    maxSessions: MCP_MAX_SESSIONS,
    maxTokenSessions: MCP_MAX_TOKEN_SESSIONS,
    maxWorkspaceSessions: MCP_MAX_WORKSPACE_SESSIONS,
  },
): Server {
  const sessions = new Map<string, McpHttpSession>();
  let stopping = false;
  const allowedHosts = new Set([
    deps.config.MCP_HOST,
    new URL(deps.config.APP_URL).hostname,
    ...(deps.config.MCP_PUBLIC_URL === undefined
      ? []
      : [new URL(deps.config.MCP_PUBLIC_URL).hostname]),
    ...MCP_LOOPBACK_HOSTS,
  ]);
  const closeSession = async (id: string, session: McpHttpSession) => {
    session.retired = true;
    if (session.active > 0) return;
    try {
      await session.server.close();
    } catch (error) {
      deps.logger.error(safeErrorDiagnostic(error), MCP_SESSION_CLOSE_FAILED);
    } finally {
      if (sessions.get(id) === session) sessions.delete(id);
    }
  };
  const sweep = () => {
    for (const [id, session] of sessions) {
      if (deps.now().getTime() - session.lastUsed >= options.idleMs) {
        void closeSession(id, session);
      }
    }
  };
  const timer = setInterval(sweep, options.sweepMs);
  timer.unref();
  const http = createServer((req, res) => {
    const reply = (status: number, error: string) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        ...(status === HTTP_UNAUTHORIZED
          ? { 'www-authenticate': 'Bearer' }
          : {}),
        ...(status === HTTP_METHOD_NOT_ALLOWED
          ? { allow: MCP_HTTP_ALLOW }
          : {}),
      });
      res.end(JSON.stringify({ error }));
    };
    const path = requestPathSchema.safeParse(req.url);
    if (!path.success) {
      reply(HTTP_BAD_REQUEST, MCP_BAD_TARGET);
      return;
    }
    if (path.data !== MCP_PATH) {
      reply(HTTP_NOT_FOUND, MCP_NOT_FOUND);
      return;
    }
    const host = hostHeaderSchema.safeParse(req.headers.host);
    if (
      !host.success ||
      !URL.canParse(`http://${host.data}`) ||
      !allowedHosts.has(new URL(`http://${host.data}`).hostname)
    ) {
      reply(HTTP_FORBIDDEN, MCP_HOST_REFUSED);
      return;
    }
    const origin = originHeaderSchema.safeParse(req.headers.origin);
    if (
      !origin.success ||
      (origin.data !== undefined &&
        !deps.config.MCP_ALLOWED_ORIGINS.includes(origin.data))
    ) {
      reply(HTTP_FORBIDDEN, MCP_ORIGIN_REFUSED);
      return;
    }
    if (!MCP_HTTP_METHODS.some((method) => method === req.method)) {
      reply(HTTP_METHOD_NOT_ALLOWED, MCP_METHOD_REFUSED);
      return;
    }
    const presented = bearerHeaderSchema.safeParse(req.headers.authorization);
    if (!presented.success) {
      reply(HTTP_UNAUTHORIZED, MCP_BEARER_REFUSED);
      return;
    }
    const handle = async () => {
      const principal = await deps.resolveToken(presented.data);
      const header = sessionHeaderSchema.safeParse(
        req.headers['mcp-session-id'],
      );
      if (principal === null) {
        reply(HTTP_UNAUTHORIZED, MCP_BEARER_REFUSED);
        const heldId = header.success ? header.data : undefined;
        const held = heldId === undefined ? undefined : sessions.get(heldId);
        if (
          heldId !== undefined &&
          held?.bearerDigest === accountDigest(presented.data)
        )
          await closeSession(heldId, held);
        return;
      }
      if (!header.success) {
        reply(HTTP_NOT_FOUND, MCP_SESSION_REFUSED);
        return;
      }
      sweep();
      if (stopping) {
        reply(HTTP_NOT_FOUND, MCP_SESSION_REFUSED);
        return;
      }
      const id = header.data ?? randomUUID();
      let session = sessions.get(id);
      if (header.data !== undefined) {
        if (
          session === undefined ||
          session.retired ||
          !sameMcpPrincipal(session.principal, principal)
        ) {
          reply(HTTP_NOT_FOUND, MCP_SESSION_REFUSED);
          return;
        }
      } else {
        if (req.method !== 'POST') {
          reply(HTTP_BAD_REQUEST, MCP_SESSION_REFUSED);
          return;
        }
        const live = [...sessions.values()];
        const tokenSessions = live.filter(
          (entry) => entry.principal.tokenId === principal.tokenId,
        ).length;
        const workspaceSessions = live.filter(
          (entry) => entry.principal.workspaceId === principal.workspaceId,
        ).length;
        if (
          sessions.size >= options.maxSessions ||
          tokenSessions >= options.maxTokenSessions ||
          workspaceSessions >= options.maxWorkspaceSessions
        ) {
          reply(HTTP_TOO_MANY_REQUESTS, MCP_SESSION_REFUSED);
          return;
        }
        const authenticate = (transaction?: DbTransaction) =>
          deps.resolveToken(presented.data, transaction);
        const server = createMcpServer({ ...deps, authenticate });
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => id,
          enableJsonResponse: true,
          onsessioninitialized: () => {
            const initialized = sessions.get(id);
            if (initialized !== undefined) initialized.initialized = true;
          },
        });
        session = {
          principal,
          bearerDigest: accountDigest(presented.data),
          server,
          transport,
          initialized: false,
          retired: false,
          active: 0,
          lastUsed: deps.now().getTime(),
        };
        sessions.set(id, session);
        try {
          await server.connect(transport);
        } catch (error) {
          await closeSession(id, session);
          throw error;
        }
      }
      const current = session;
      current.lastUsed = deps.now().getTime();
      if (req.method === 'DELETE') {
        if (
          !protocolHeaderSchema.safeParse(req.headers['mcp-protocol-version'])
            .success
        ) {
          reply(HTTP_BAD_REQUEST, MCP_PROTOCOL_REFUSED);
          return;
        }
        current.retired = true;
        res.writeHead(HTTP_OK);
        res.end();
        await closeSession(id, current);
        return;
      }
      const operation = req.method === 'POST';
      if (operation) current.active += 1;
      try {
        await current.transport.handleRequest(req, res);
      } finally {
        if (operation) current.active -= 1;
        current.lastUsed = deps.now().getTime();
        if (!current.initialized || current.retired) {
          await closeSession(id, current);
        }
      }
    };
    void handle().catch((error: unknown) => {
      deps.logger.error(safeErrorDiagnostic(error), MCP_REQUEST_FAILED);
      if (!res.headersSent) reply(HTTP_INTERNAL_ERROR, MCP_INTERNAL_ERROR);
    });
  });
  http.requestTimeout = MCP_REQUEST_TIMEOUT_MS;
  const close = http.close.bind(http);
  http.close = (callback) => {
    stopping = true;
    clearInterval(timer);
    for (const [id, session] of sessions) void closeSession(id, session);
    return close(callback);
  };
  return http;
}
