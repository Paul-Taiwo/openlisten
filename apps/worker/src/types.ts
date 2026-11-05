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
  EnvSource,
  AdminLimits,
  OutboundFetch,
  BatchFamily,
  ExecutionState,
  HeldReason,
  ProjectJobKind,
  QueueName,
  WorkspaceStatus,
  PlanId,
  schema,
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
  LinearAccess,
  OutputConfig,
  OutputOptions,
  SmtpConfig,
  SpikeAlert,
  SpikeSurge,
  connectedLinearTransport,
  refreshLinearGrant,
} from '@openlisten/outputs';
import type { FetchResult } from '@openlisten/sources';
import type { Job, Queue, Worker } from 'bullmq';
import type { SQL } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { Redis } from 'ioredis';
import type { z } from 'zod';

import type { PROJECT_JOB_FAMILIES, REDRIVE_FAMILIES } from './constants.ts';
import type { ProviderOutcomeError } from './execution/providerOutcomeError.ts';
import type { reservationSchema } from './schemas.ts';

export type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface PollContext {
  source: Source;
  project: Project;
  budget: BudgetGuard;
  surgeActive: boolean;
  signal: AbortSignal;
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

export type MentionUpdate = PgUpdateSetSource<typeof schema.mentions>;

export interface DispatchFamily {
  name: BatchFamily;
  batchId:
    | typeof schema.mentions.classifyBatchId
    | typeof schema.mentions.alertsBatchId;
  queuedAt:
    | typeof schema.mentions.classifyQueuedAt
    | typeof schema.mentions.alertsQueuedAt;
  heldAt:
    typeof schema.mentions.classifyHeldAt | typeof schema.mentions.alertsHeldAt;
  failures:
    | typeof schema.mentions.classifyFailures
    | typeof schema.mentions.alertsFailures;
  failedBatch:
    | typeof schema.mentions.classifyFailedBatch
    | typeof schema.mentions.alertsFailedBatch;
  pending: SQL;
  terminal: SQL;
  batchSize(config: Config): number;
  queueLimit(config: Config): number;
  assign(batchId: string): MentionUpdate;
  queued(at: Date): MentionUpdate;
  release(): MentionUpdate;
  hold(reason: HeldReason, at: Date): MentionUpdate;
  failed(batchId: string): MentionUpdate;
}

export interface BatchClaim {
  family: BatchFamily;
  batchId: string;
  token: string;
}

export interface ClaimRequest {
  family: DispatchFamily;
  batchId: string;
  projectId: string;
  mentionIds: string[];
  workspaceId: string;
  token: string;
  now: Date;
}

export type BatchClaimOutcome =
  | { status: 'stale' | 'blocked' }
  | { status: 'claimed'; claim: BatchClaim; owned: string[] };

export type ExecutionEnd = 'finished' | 'uncertain';

export interface ClaimSnapshot {
  state: ExecutionState;
  generation: number;
  token: string;
}

export interface RecoveryDeps {
  db: Db;
  redis: Redis;
  prefix: string;
  queue: Queue;
  family: DispatchFamily;
  workspaceId: string;
  now: Date;
  logger: Logger;
}

export interface JobAttempt {
  token: string;
  final: boolean;
}

export interface PollDeps {
  db: Db;
  redis: Redis;
  classifyQueue: Queue;
  alertsQueue: Queue;
  pollers: Record<string, Poller>;
  classifierReady: boolean;
  config: Config;
  limits: AdminLimits;
  logger: Logger;
  now: () => Date;
  signal: AbortSignal;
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
  limits: AdminLimits;
  logger: Logger;
  now: () => Date;
  signal: AbortSignal;
}

export interface ClassifyOutcome {
  classified: number;
  unclassified: number;
  alerted: number;
  stopped: boolean;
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
  claim: BatchClaim;
  project: { id: string; name: string; description: string; packs: string[] };
  budget: BudgetGuard;
  hashOf: Map<string, string>;
  now: () => Date;
}

export interface GroupOutcome {
  exhausted: boolean;
  failed: string[];
  labels: Map<string, Classification>;
  failure: ProviderOutcomeError | null;
  stopped: boolean;
}

export interface OutputClient {
  sendDigest(
    output: DigestOutputConfig,
    digest: Digest,
    options: OutputOptions,
  ): Promise<void>;
  createLinearIssue(
    access: LinearAccess,
    request: LinearIssueRequest,
    options: OutputOptions,
  ): Promise<LinearIssueResult>;
  connectedLinearTransport: typeof connectedLinearTransport;
  refreshLinearGrant: typeof refreshLinearGrant;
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
  signal: AbortSignal;
}

export interface AlertsOutcome {
  sent: number;
  failed: number;
}

export interface AlertsJobOutcome extends AlertsOutcome {
  stopped: boolean;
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

export interface ConnectedLinearDelivery {
  deps: AlertsDeps;
  claim: BatchClaim;
  route: Route;
  project: AlertProject;
  mentions: AlertMention[];
  workspaceId: string;
  key: string;
  now: () => Date;
}

export interface RouteOutcome extends AlertsOutcome {
  retry: Error | null;
}

export interface AlertRouteOutcome extends RouteOutcome {
  retry: ProviderOutcomeError | null;
  stopped: boolean;
  paused: boolean;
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
  minRelevance: number;
  weights: Record<CoreLabel, number>;
}

export interface SpikeDeps {
  db: Db;
  outputs: OutputClient;
  packs: RegionPack[];
  config: Config;
  limits: AdminLimits;
  logger: Logger;
  now: () => Date;
  signal: AbortSignal;
  onRequest: () => void;
  classifying: boolean;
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

export interface SpikeProjectOutcome extends SpikeCheckOutcome {
  retry: Error | null;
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
  gone: boolean;
}

export interface SuggestDeps {
  db: Db;
  redis: Redis;
  llm: LlmSetup | null;
  config: Config;
  limits: AdminLimits;
  logger: Logger;
  now: () => Date;
}

export type SuggestOutcome =
  'missing' | 'not-due' | 'no-llm' | 'no-posts' | 'suggested' | 'nothing-new';

export interface BriefDeps {
  appUrl: string;
  db: Db;
  redis: Redis;
  outputs: OutputClient;
  llm: LlmSetup | null;
  config: Config;
  limits: AdminLimits;
  logger: Logger;
  now: () => Date;
  signal: AbortSignal;
  onRequest: () => void;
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
  overflow: { label: string; count: number }[];
}

export interface BriefRunOutcome {
  built: number;
  sent: number;
  failed: number;
}

export interface BriefProjectOutcome extends BriefRunOutcome {
  retry: Error | null;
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
  limits: AdminLimits;
  pollers: Record<string, Poller>;
  llm: LlmSetup | null;
  jev: JevSetup | null;
  llmStatus: string;
  jevStatus: string;
  credentialed: OutboundFetch;
}

export type DeferReason =
  | 'locked'
  | 'settings-unreadable'
  | 'routes-unreadable'
  | 'admin-invalid'
  | 'invalid'
  | 'packs'
  | 'no-classifier';

export type WorkspaceAdmission =
  | { kind: 'run'; workspaceId: string; runtime: Runtime }
  | { kind: 'skip'; reason: 'missing' | 'suspended' | 'paused' }
  | { kind: 'defer'; workspaceId: string; reason: DeferReason };

export interface RegistryEntry {
  key: string;
  sequence: number;
  admission: WorkspaceAdmission;
}

export interface LeaseRequest {
  key: string;
  limit: number;
  leaseMs: number;
  renewEveryMs: number;
}

export interface SchedulerSpec {
  queue: Queue;
  id: string;
  name: string;
  every: number;
  attempts: number | null;
  backoffMs: number | null;
}

export interface PackHolder {
  current: RegionPack[];
}

export interface StartupPolicy {
  attempts: number;
  delayMs: number;
}

export interface KnobsDeps {
  db: Db;
  env: EnvSource;
  redis: Redis;
  lockKey: string;
  queues: Record<QueueName, Queue>;
  workers: { poll: Worker; classify: Worker };
  packs: PackHolder;
  logger: Logger;
}

export type KnobsOutcome =
  | { status: 'unavailable' }
  | { status: 'reconciled'; shared: boolean; changed: number };

export type Reservation = z.infer<typeof reservationSchema>;

export type ProjectJobFamilyName = (typeof PROJECT_JOB_FAMILIES)[number];

export interface HeldOccurrence {
  identity: string;
  value: string;
  occurrenceId: string;
  reservedAt: number;
  live: boolean;
  updatedAt: Date | null;
}

export type RedriveFamily = (typeof REDRIVE_FAMILIES)[number];

export interface RedriveRequest {
  workspaceId: string;
  family: RedriveFamily;
  projectId: string | null;
  acceptUncertain: boolean;
}

export type RedriveOutcome =
  { status: 'mismatch' } | { status: 'done'; rows: number; identities: number };

export interface PruneDeps {
  db: Db;
  redis: Redis;
  prefix: string;
  queues: Record<ProjectJobFamilyName, Queue>;
  logger: Logger;
}

export interface RunScope {
  family: ProjectJobFamilyName;
  workspaceId: string;
  projectId: string;
  kind: ProjectJobKind;
}

export type RunOutcome =
  | 'succeeded'
  | 'noop'
  | 'uncertain'
  | 'stopped'
  | 'stale'
  | 'retrying'
  | 'failed_provider'
  | 'failed_other';

export interface ProjectJobRequest {
  kind: ProjectJobKind;
  identity: string;
  name: string;
  data: Record<string, unknown>;
}

export interface ProjectJobFamily {
  name: ProjectJobFamilyName;
  queue: Queue;
  plan(
    project: Project,
    runtime: Runtime,
    now: Date,
  ): Promise<ProjectJobRequest[]>;
}

export interface ProjectExecution {
  signal: AbortSignal;
  requested: () => void;
}

export interface ProjectWork<T> {
  executed: boolean;
  result: T;
}

export interface ProjectJobSpec {
  family: ProjectJobFamilyName;
  queue: QueueName;
  kind: ProjectJobKind;
  projectId: string;
}

export interface ProjectJobDeps {
  db: Db;
  redis: Redis;
  prefix: string;
  registry: RuntimeRegistry;
  now: () => Date;
  logger: Logger;
  lease(
    queue: QueueName,
    runtime: Runtime,
    job: Job,
    token: string | undefined,
  ): LeaseRun;
}

export interface ProjectControl {
  db: Db;
  redis: Redis;
  prefix: string;
  runtimes: Runtime[];
  now: Date;
}

export type LeaseFactory = (
  queue: QueueName,
  runtime: Runtime,
  queueLimit: number,
  job: Job,
  token: string | undefined,
) => LeaseRun;

export interface LeaseFactoryOptions {
  redis: Redis;
  prefix: string;
  logger: Logger;
  now: () => Date;
  contended: Set<string>;
}

export type JobProcessor = (
  job: Job,
  token: string | undefined,
) => Promise<unknown>;

export interface ProcessorDepsOptions {
  appUrl: string;
  db: Db;
  redis: Redis;
  queues: Record<QueueName, Queue>;
  registry: RuntimeRegistry;
  outputs: OutputClient;
  logger: Logger;
  now: () => Date;
  prefix: string;
  contended: Set<string>;
}

export interface ProcessorDeps {
  appUrl: string;
  db: Db;
  redis: Redis;
  queues: Record<QueueName, Queue>;
  registry: RuntimeRegistry;
  outputs: OutputClient;
  logger: Logger;
  now: () => Date;
  lease: LeaseFactory;
  projectJobs: ProjectJobDeps;
  projectControl: () => Promise<ProjectControl>;
}

export interface LeaseRun {
  redis: Redis;
  request: LeaseRequest;
  job: Job;
  token: string | undefined;
  now: Date;
  onContended(): void;
}

export interface WorkspaceLease {
  signal: AbortSignal;
  release(): Promise<void>;
}

export interface WorkspaceTuple {
  status: WorkspaceStatus;
  paused: boolean;
  plan: PlanId;
  settings: string;
  networkRevision: number;
  adminSettings: string;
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
  maxWorkspaces: number;
}
