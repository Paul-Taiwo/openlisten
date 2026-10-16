import type {
  BudgetGuard,
  Config,
  CoreLabel,
  Db,
  DbTransaction,
  DeliveryStatus,
  Logger,
  Project,
  RawMention,
  RegionPack,
  Route,
  Sentiment,
  Source,
  OperatorLimits,
  WorkspaceStatus,
} from '@openlisten/core';
import type {
  Classification,
  ClassifierPack,
  JevSetup,
  LlmSetup,
} from '@openlisten/llm';
import type {
  AlertMention,
  AlertProject,
  Brief,
  Digest,
  DigestOutputConfig,
  EmailOptions,
  LinearIssueRequest,
  LinearIssueResult,
  LinearOutputConfig,
  OutputConfig,
  OutputOptions,
  SmtpConfig,
  SpikeAlert,
  SpikeSurge,
} from '@openlisten/outputs';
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
  classifierReady: boolean;
  config: Config;
  limits: OperatorLimits;
  logger: Logger;
  now: () => Date;
}

export type PollOutcome =
  | { status: 'skipped' | 'locked' | 'disabled' }
  | { status: 'polled'; fetched: number; inserted: number; queued: number };

export interface ClassifyDeps {
  workspaceId: string;
  db: Db;
  redis: Redis;
  alertsQueue: Queue;
  llm: LlmSetup | null;
  jev: JevSetup | null;
  packs: ClassifierPack[];
  config: Config;
  limits: OperatorLimits;
  logger: Logger;
  now: () => Date;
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
  project: { id: string; name: string; description: string; packs: string[] };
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

export interface OutputClient {
  sendDigest(
    output: DigestOutputConfig,
    digest: Digest,
    options: OutputOptions,
  ): Promise<void>;
  createLinearIssue(
    output: LinearOutputConfig,
    request: LinearIssueRequest,
    options: OutputOptions,
  ): Promise<LinearIssueResult>;
  sendSpikeAlert(
    output: DigestOutputConfig,
    alert: SpikeAlert,
    options: OutputOptions,
  ): Promise<void>;
  sendBrief(
    output: DigestOutputConfig,
    brief: Brief,
    options: OutputOptions,
  ): Promise<void>;
  sendBriefEmail(
    smtp: SmtpConfig,
    brief: Brief,
    options: EmailOptions,
  ): Promise<void>;
}

export interface AlertsDeps {
  db: Db;
  outputs: OutputClient;
  config: Config;
  logger: Logger;
  now: () => Date;
}

export interface AlertsOutcome {
  sent: number;
  failed: number;
}

export interface RouteDelivery {
  deps: AlertsDeps;
  tx: Transaction;
  route: Route;
  output: OutputConfig;
  project: AlertProject;
  mentions: AlertMention[];
  workspaceId: string;
  now: () => Date;
}

export interface RouteOutcome extends AlertsOutcome {
  retry: Error | null;
}

export interface DeliveryRecord {
  routeId: string;
  mentionIds: string[];
  status: DeliveryStatus;
  lastError: string | null;
  externalUrl: string | null;
  updatedAt: Date;
}

export interface SpikeSettings {
  windowMinutes: number;
  minMentions: number;
  baselineMultiplier: number;
  baselineDays: number;
  ceoTagWeight: number;
  surgeHours: number;
  minAuthors: number;
}

export interface SpikeDeps {
  db: Db;
  outputs: OutputClient;
  packs: RegionPack[];
  config: Config;
  limits: OperatorLimits;
  logger: Logger;
  now: () => Date;
}

export interface SpikeMeasure extends Pick<
  SpikeAlert,
  | 'mentions'
  | 'authors'
  | 'weightedCount'
  | 'baselinePerWindow'
  | 'founderTags'
  | 'labelCounts'
  | 'topPosts'
> {
  triggered: boolean;
}

export interface SpikeCheckOutcome extends AlertsOutcome {
  detected: number;
}

export interface SpikeDeliveryRecord {
  spikeId: string;
  routeId: string;
  status: DeliveryStatus;
  lastError: string | null;
  updatedAt: Date;
}

export interface SurgePlan {
  surge: SpikeSurge | null;
  sourceIds: string[];
}

export interface DeliveryFailure {
  status: Extract<DeliveryStatus, 'failed' | 'retrying'>;
  lastError: string;
  definitive: boolean;
}

export interface SuggestDeps {
  db: Db;
  redis: Redis;
  llm: LlmSetup | null;
  config: Config;
  limits: OperatorLimits;
  logger: Logger;
  now: () => Date;
}

export type SuggestOutcome =
  'missing' | 'not-due' | 'no-llm' | 'no-posts' | 'suggested' | 'nothing-new';

export interface BriefDeps {
  db: Db;
  redis: Redis;
  outputs: OutputClient;
  llm: LlmSetup | null;
  config: Config;
  limits: OperatorLimits;
  logger: Logger;
  now: () => Date;
}

export interface BriefPeriod {
  date: string;
  start: Date;
  end: Date;
}

export interface BriefMentions {
  mentionsSeen: number;
  relevantCount: number;
  mentions: AlertMention[];
}

export interface BriefRunOutcome {
  built: number;
  sent: number;
  failed: number;
}

export interface Unlabelled {
  label: string | null;
  parentLabel: CoreLabel | null;
  sentiment: Sentiment | null;
  relevance: number | null;
}

export type LabelledRow<T extends Unlabelled> = Omit<T, keyof Unlabelled> & {
  label: string;
  parentLabel: CoreLabel;
  sentiment: Sentiment;
  relevance: number;
};

export interface BriefSend {
  destination: string;
  send: ((tx: DbTransaction) => Promise<void>) | null;
}

export interface MatchedMention {
  mention: RawMention;
  matchedKeywords: string[];
}

export interface Runtime {
  workspaceId: string;
  networkRevision: number;
  packs: RegionPack[];
  config: Config;
  limits: OperatorLimits;
  pollers: Record<string, Poller>;
  llm: LlmSetup | null;
  jev: JevSetup | null;
  llmStatus: string;
  jevStatus: string;
}

export type DeferReason =
  | 'locked'
  | 'settings-unreadable'
  | 'routes-unreadable'
  | 'import-required'
  | 'operator-invalid'
  | 'invalid'
  | 'packs'
  | 'no-classifier';

export type WorkspaceAdmission =
  | { kind: 'run'; workspaceId: string; runtime: Runtime }
  | { kind: 'skip'; reason: 'missing' | 'suspended' }
  | { kind: 'defer'; workspaceId: string; reason: DeferReason };

export interface RegistryEntry {
  key: string;
  sequence: number;
  admission: WorkspaceAdmission;
}

export interface WorkspaceTuple {
  status: WorkspaceStatus;
  settings: string;
  networkRevision: number;
  operator: string;
  routes: string;
}

export interface RuntimeRegistry {
  forWorkspace(workspaceId: string): Promise<WorkspaceAdmission>;
  forProject(projectId: string): Promise<WorkspaceAdmission>;
  forSource(sourceId: string): Promise<WorkspaceAdmission>;
  ready(): Promise<Runtime[]>;
}

export interface RuntimeRegistryOptions {
  db: Db;
  env: NodeJS.ProcessEnv;
  logger: Logger;
  now: () => Date;
  encryptionKey: string | undefined;
}

export type ProjectRuntime = (projectId: string) => Promise<WorkspaceAdmission>;

export interface SpikeScan {
  db: Db;
  outputs: OutputClient;
  logger: Logger;
  now: () => Date;
  runtimeFor: ProjectRuntime;
}

export interface BriefScan {
  db: Db;
  redis: Redis;
  outputs: OutputClient;
  logger: Logger;
  now: () => Date;
  runtimeFor: ProjectRuntime;
}
