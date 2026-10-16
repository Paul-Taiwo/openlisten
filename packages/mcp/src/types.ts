import type { Db, EnvSource, InfraConfig, Logger } from '@openlisten/core';
import type {
  LinearIssueRequest,
  LinearIssueResult,
  LinearOutputConfig,
  OutputOptions,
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
  db: Db;
  config: InfraConfig;
  env: EnvSource;
  logger: Logger;
  createLinearIssue: (
    output: LinearOutputConfig,
    request: LinearIssueRequest,
    options: OutputOptions,
  ) => Promise<LinearIssueResult>;
  now: () => Date;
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
}

export interface BriefResult {
  untrusted: string;
  date: string;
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
