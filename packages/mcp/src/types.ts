import type { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { createMcpServer } from './server/createMcpServer.ts';
import type {
  Db,
  DbTransaction,
  EnvSource,
  InfraConfig,
  Logger,
  McpPrincipal,
  WorkspaceContext,
} from '@openlisten/core';
import type {
  LinearIssueRequest,
  LinearIssueResult,
  LinearAccess,
  OutputOptions,
  connectedLinearTransport,
  refreshLinearGrant,
} from '@openlisten/outputs';
import type { z } from 'zod';

import type {
  createLinearIssueInput,
  getBriefInput,
  listLeadsInput,
  markHandledInput,
  searchMentionsInput,
} from './schemas.ts';

type Args<T extends z.ZodRawShape> = z.infer<z.ZodObject<T>>;

export type SearchMentionsArgs = Args<typeof searchMentionsInput>;
export type GetBriefArgs = Args<typeof getBriefInput>;
export type ListLeadsArgs = Args<typeof listLeadsInput>;
export type MarkHandledArgs = Args<typeof markHandledInput>;
export type CreateLinearIssueArgs = Args<typeof createLinearIssueInput>;

export interface McpDeps {
  authenticate: (transaction?: DbTransaction) => Promise<McpPrincipal | null>;
  db: Db;
  config: InfraConfig;
  env: EnvSource;
  logger: Logger;
  createLinearIssue: (
    access: LinearAccess,
    request: LinearIssueRequest,
    options: OutputOptions,
  ) => Promise<LinearIssueResult>;
  connectedLinearTransport: typeof connectedLinearTransport;
  refreshLinearGrant: typeof refreshLinearGrant;
  now: () => Date;
}
export interface McpHttpDeps extends Omit<McpDeps, 'authenticate'> {
  resolveToken: (
    token: string,
    transaction?: DbTransaction,
  ) => Promise<McpPrincipal | null>;
}
export interface McpContext extends WorkspaceContext {
  principal: McpPrincipal;
}

export interface ConnectedIssueTarget {
  key: string;
  routeId: string;
  project: { id: string; workspaceId: string };
  context: McpContext;
  request: LinearIssueRequest;
  timeoutMs: number;
}

export interface MentionResult {
  id: string;
  url: string;
  source: string;
  author: string | null;
  postedAt: string;
  label: string | null;
  parentLabel: string | null;
  relevance: number | null;
  sentiment: string | null;
  summary: string | null;
  text: string;
  handled: boolean;
  dismissed: boolean;
}

export interface BriefResult {
  untrusted: string;
  date: string | null;
  found: boolean;
  body: string | null;
}

export interface MarkHandledResult {
  id: string;
  handled: number;
}

export interface LinearIssueToolResult {
  issueUrl: string;
  created: boolean;
}

export interface MentionsResult {
  untrusted: string;
  mentions: MentionResult[];
}

export interface McpHttpSessionOptions {
  idleMs: number;
  sweepMs: number;
  maxSessions: number;
  maxTokenSessions: number;
  maxWorkspaceSessions: number;
}

export interface McpHttpSession {
  readonly principal: McpPrincipal;
  readonly bearerDigest: string;
  server: ReturnType<typeof createMcpServer>;
  transport: StreamableHTTPServerTransport;
  initialized: boolean;
  retired: boolean;
  active: number;
  lastUsed: number;
}
