import type {
  BudgetGuard,
  Config,
  Db,
  Logger,
  Project,
  Source,
} from '@openlisten/core';
import type {
  Classification,
  ClassifierPack,
  JevSetup,
  LlmSetup,
} from '@openlisten/llm';
import type { FetchResult } from '@openlisten/sources';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface PollContext {
  source: Source;
  project: Project;
  budget: BudgetGuard;
  surgeActive: boolean;
}

export type Poller = (context: PollContext) => Promise<FetchResult> | null;

export interface MentionBatchJob {
  projectId: string;
  mentionIds: string[];
}

export type ClassifyJob = MentionBatchJob;
export type AlertsJob = MentionBatchJob;

export interface PendingRow {
  id: string;
  projectId: string;
}

export interface UnsentRow extends PendingRow {
  batchId: string | null;
}

export interface PollDeps {
  db: Db;
  redis: Redis;
  classifyQueue: Queue;
  alertsQueue: Queue;
  pollers: Record<string, Poller>;
  config: Config;
  logger: Logger;
  now?: () => Date;
}

export type PollOutcome =
  | { status: 'skipped' | 'locked' | 'disabled' }
  | { status: 'polled'; fetched: number; inserted: number; queued: number };

export interface ClassifyDeps {
  db: Db;
  redis: Redis;
  alertsQueue: Queue;
  llm: LlmSetup | null;
  jev: JevSetup | null;
  packs: ClassifierPack[];
  config: Config;
  logger: Logger;
  now?: () => Date;
}

export interface ClassifyOutcome {
  classified: number;
  unclassified: number;
  alerted: number;
}

export interface PendingMention {
  id: string;
  text: string;
  sourceType: string;
  contentHash: string;
}

export interface ClassifyContext {
  deps: ClassifyDeps;
  jobId: string;
  project: { id: string; name: string; description: string };
  budget: BudgetGuard;
  hashOf: Map<string, string>;
  now: () => Date;
}

export interface GroupOutcome {
  exhausted: boolean;
  failed: string[];
  labels: Map<string, Classification>;
  failure: Error | null;
}
