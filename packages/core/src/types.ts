import type { Socket } from 'node:net';
import type { Redis } from 'ioredis';
import type { DestinationStream, Logger } from 'pino';
import type { z } from 'zod';

import type {
  OUTBOUND_PURPOSES,
  OUTBOUND_SCHEMES,
  ACCOUNT_TOKEN_PURPOSES,
  BRIEF_QUIET_DAY_MODES,
  CAPABILITIES,
  CORE_LABELS,
  INFRA_CONFIG_KEYS,
  KEYWORD_GROUPS,
  MCP_SCOPES,
  WORKSPACE_ROLES,
  WORKSPACE_STATUSES,
  DELIVERY_STATUSES,
  LLM_EFFORTS,
  LLM_PROVIDERS,
  LOG_FORMATS,
  LOG_LEVELS,
  QUEUE_NAMES,
  BATCH_FAMILIES,
  EXECUTION_STATES,
  HELD_REASONS,
  PROJECT_JOB_KINDS,
  PROJECT_RUN_DISPOSITIONS,
  PROJECT_RUN_STATES,
  SENTIMENTS,
  SETTINGS_KEYS,
  ADDRESS_CLASSES,
  SMTP_TLS_MODES,
  OUTBOUND_REFUSAL_KINDS,
  OUTBOUND_SCOPE_KINDS,
  NETWORK_EXCEPTION_APPROVED,
  NETWORK_EXCEPTION_REMOVED,
} from './constants.ts';
import type { createDb } from './db/createDb.ts';
import type { mentions, projects, routes, sources } from './db/schema.ts';
import type {
  policySnapshotSchema,
  networkExceptionApprovalSchema,
  networkExceptionRemovalSchema,
  systemEmailSchema,
  memberChangeSchema,
  briefScheduleSchema,
  configSchema,
  operatorLimitsSchema,
  operatorSettingsSchema,
  rawMentionSchema,
  regionPackSchema,
  routeMatchSchema,
  settingsValuesSchema,
  workspaceOptionsSchema,
  workspaceSecretsSchema,
} from './schemas.ts';

export type { Logger } from 'pino';

export type LogLevel = (typeof LOG_LEVELS)[number];
export type LogFormat = (typeof LOG_FORMATS)[number];
export type LlmProviderName = (typeof LLM_PROVIDERS)[number];
export type LlmEffort = (typeof LLM_EFFORTS)[number];
export type CoreLabel = (typeof CORE_LABELS)[number];
export type KeywordGroup = (typeof KEYWORD_GROUPS)[number];
export type Sentiment = (typeof SENTIMENTS)[number];
export type QueueName = (typeof QUEUE_NAMES)[number];
export type BatchFamily = (typeof BATCH_FAMILIES)[number];
export type ExecutionState = (typeof EXECUTION_STATES)[number];
export type HeldReason = (typeof HELD_REASONS)[number];
export type ProjectJobKind = (typeof PROJECT_JOB_KINDS)[number];
export type ProjectRunState = (typeof PROJECT_RUN_STATES)[number];
export type ProjectRunDisposition = (typeof PROJECT_RUN_DISPOSITIONS)[number];
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export type RawMention = z.infer<typeof rawMentionSchema>;
export type Config = z.infer<typeof configSchema>;
export type InfraConfig = Pick<Config, (typeof INFRA_CONFIG_KEYS)[number]>;
export type EnvSource = Record<string, string | undefined>;
export type BootstrapFileResult =
  | { status: 'ok'; config: InfraConfig }
  | { status: 'unreadable'; code: string }
  | { status: 'invalid'; problems: string };
export type RegionPack = z.infer<typeof regionPackSchema>;

export type Db = ReturnType<typeof createDb>;
export type Mention = typeof mentions.$inferSelect;
export type NewMention = typeof mentions.$inferInsert;
export type BriefQuietDay = (typeof BRIEF_QUIET_DAY_MODES)[number];
export type WorkspaceStatus = (typeof WORKSPACE_STATUSES)[number];
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];
export type AccountTokenPurpose = (typeof ACCOUNT_TOKEN_PURPOSES)[number];
export type McpScope = (typeof MCP_SCOPES)[number];
export type BriefSchedule = z.infer<typeof briefScheduleSchema>;
export type Project = typeof projects.$inferSelect;
export type Source = typeof sources.$inferSelect;
export type Route = typeof routes.$inferSelect;

export type RouteMatch = z.infer<typeof routeMatchSchema>;

export type BudgetProvider = 'x' | 'llm';

export interface BudgetStatus {
  capUsd: number;
  spentUsd: number;
  warning: boolean;
  exhausted: boolean;
  overrunUsd: number;
}

export interface BudgetReservation {
  settle(actualUsd: number, queryKey: string): Promise<BudgetStatus>;
  release(): Promise<void>;
}

export interface BudgetGuard {
  reserve(worstCaseUsd: number): Promise<BudgetReservation>;
}

export interface Spend {
  capUsd: number;
  spentUsd: number;
  perQuery: Record<string, number>;
  projectedUsd: number;
  recorded: boolean;
}

export interface CapRule {
  defaultUsd: number;
  maxUsd: number;
}
export interface BudgetGuardOptions {
  db: Db;
  redis: Redis;
  projectId: string;
  provider: BudgetProvider;
  cap: CapRule;
  warningPercent: number;
  now: () => Date;
  logger: Logger;
}

export interface LoggerOptions {
  name: string;
  level?: LogLevel;
  format?: LogFormat;
  destination?: DestinationStream;
}

export interface HandleCheckOptions {
  bearerToken: string;
  pricePerUserRead: number;
  timeoutMs: number;
  budget: BudgetGuard;
  fetch: OutboundFetch;
}

export interface HandleCheckResult {
  checked: number;
  costUsd: number;
}

export interface HandleVerification {
  db: Db;
  redis: Redis;
  env: EnvSource;
  projectId: string;
  packs: RegionPack[];
  check: (
    packs: RegionPack[],
    options: HandleCheckOptions,
  ) => Promise<HandleCheckResult>;
  logger: Logger;
  now: () => Date;
}

export interface TestDatabase {
  url: string;
  drop: () => Promise<void>;
}

export interface DeniedPolicyFetch {
  fetch: OutboundFetch;
  resolved: string[];
}

export type SettingsKey = (typeof SETTINGS_KEYS)[number];
export type SettingsValues = z.infer<typeof settingsValuesSchema>;
export type StoredSettings =
  | {
      status: 'ok';
      secrets: WorkspaceSecrets;
      options: WorkspaceOptions;
      revision: number;
    }
  | { status: 'none' | 'unreadable'; revision: number };
export type WorkspaceRebind = 'ok' | 'no-key' | 'unreadable';
export type ResetEligibility =
  | { status: 'eligible'; revision: number }
  | { status: 'missing' | 'healthy' | 'legacy' };
export type SettingsResetOutcome = 'ok' | 'conflict' | 'not-eligible';
export type RouteValidator = (value: unknown) => boolean;
export interface UnreadableRoute {
  id: string;
  projectId: string;
}
export type WorkspaceState =
  | 'ready'
  | 'locked'
  | 'suspended'
  | 'missing'
  | 'settings-unreadable'
  | 'routes-unreadable';
export type OperatorLimits = z.infer<typeof operatorLimitsSchema>;
export type OperatorSettings = z.infer<typeof operatorSettingsSchema>;
export type SystemEmail = z.infer<typeof systemEmailSchema>;
export type OperatorValues = OperatorSettings['values'];
export type OperatorValueKey = keyof OperatorValues;
export type OperatorLimitChoices = OperatorSettings['limits'];
export type OperatorLimitKey = keyof OperatorLimits;
export interface StepUpProof {
  userId: string;
  passwordHash: string;
}
export interface SystemEmailChange {
  settings: SystemEmail | null;
  password: string | null;
}
export interface OperatorChange {
  revision: number;
  set: OperatorValues;
  clear: OperatorValueKey[];
  limits: OperatorLimitChoices;
  clearLimits: OperatorLimitKey[];
  email: SystemEmailChange | null;
}
export type OperatorWriteOutcome =
  | {
      status:
        | 'ok'
        | 'import-required'
        | 'unreadable'
        | 'conflict'
        | 'password'
        | 'no-key';
    }
  | { status: 'invalid'; keys: string[] };
export interface LimitImpact {
  workspaces: number;
  projects: number;
  sources: number;
  unavailableModels: number;
}
export type WorkspaceOptions = z.infer<typeof workspaceOptionsSchema>;
export type WorkspaceSecrets = z.infer<typeof workspaceSecretsSchema>;
export type ResolvedConfig =
  | { status: 'ok'; config: Config; limits: OperatorLimits; exceeded: string[] }
  | { status: 'invalid'; problems: string[] };
export type OperatorState =
  | { status: 'pending' }
  | { status: 'invalid'; revision: number }
  | {
      status: 'ok';
      settings: OperatorSettings;
      revision: number;
      emailPasswordSaved: boolean;
    };
export type OperatorConfig =
  | { status: 'ok'; config: Config; limits: OperatorLimits }
  | { status: 'import-required' }
  | { status: 'operator-invalid' };
export type WorkspaceConfig = Extract<EffectiveConfig, { revision: number }>;
export interface ImportPlan {
  operator: string[];
  limits: string[];
  workspaces: PlannedKeys[];
}
export interface PlannedKeys {
  id: string;
  secrets: string[];
  options: string[];
}
export interface ImportOptions {
  dryRun: boolean;
  now: Date;
  limits: OperatorSettings['limits'];
}
export interface PlannedWorkspace {
  id: string;
  secrets: WorkspaceSecrets;
  options: WorkspaceOptions;
  revision: number;
}
export interface SplitSettings {
  secrets: WorkspaceSecrets;
  options: WorkspaceOptions;
}
export interface LimitedConfig {
  config: Config;
  limits: OperatorLimits;
}
export type ImportOutcome =
  | { status: 'done' | 'planned'; plan: ImportPlan }
  | { status: 'already' }
  | {
      status: 'refused';
      reason: 'no-key' | 'unreadable' | 'invalid' | 'limits';
      workspaceId: string | null;
      keys: string[];
    };
export type EffectiveConfig =
  | {
      status: 'ok';
      config: Config;
      limits: OperatorLimits;
      revision: number;
    }
  | { status: 'import-required' }
  | { status: 'operator-invalid' }
  | { status: 'unreadable' | 'invalid'; revision: number; problems: string[] };
export interface SettingsChange {
  set: SettingsValues;
  clear: SettingsKey[];
  revision: number;
}
export type SettingsWriteOutcome =
  | 'ok'
  | 'conflict'
  | 'unreadable'
  | 'invalid'
  | 'limit'
  | 'import-required'
  | 'password'
  | 'failed'
  | 'no-key';

export type DbTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];
export interface SettingsTransition {
  before: Config | null;
  after: Config;
}
export interface SettingsWriteSteps {
  authorize: (tx: DbTransaction) => Promise<boolean>;
  apply?: (
    tx: DbTransaction,
    config: Config,
    limits: OperatorLimits,
  ) => Promise<boolean>;
  approve?: (tx: DbTransaction, change: SettingsTransition) => Promise<boolean>;
}
export interface SettingsHealth {
  status: 'ok' | 'no-key' | 'locked' | 'damaged' | 'import-required';
  revision: number;
  problems: string[];
}

export interface SessionPrincipal {
  kind: 'session';
  userId: string;
  sessionId: string;
  operator: boolean;
}
export interface McpPrincipal {
  kind: 'mcp';
  userId: string;
  tokenId: string;
  workspaceId: string;
  scopes: McpScope[];
}
export type Principal = SessionPrincipal | McpPrincipal;
export interface WorkspaceContext {
  principal: Principal;
  workspaceId: string;
  role: WorkspaceRole;
}
export interface AccountsOptions {
  db: Db;
  redis: Redis;
  now: () => Date;
  namespace: string;
}
export interface AccountSession {
  token: string;
  expiresAt: Date;
}

export type Capability = (typeof CAPABILITIES)[number];

export interface PasswordParameters {
  N: number;
  r: number;
  p: number;
}

export type MemberChangeResult =
  | {
      status:
        | 'ok'
        | 'invalid'
        | 'forbidden'
        | 'password'
        | 'last-owner'
        | 'gate'
        | 'already-member';
    }
  | { status: 'invited'; token: string; expiresAt: Date };
export interface WorkspaceMember {
  userId: string;
  email: string;
  role: WorkspaceRole;
}
export interface PendingInvitation {
  id: string;
  email: string;
  role: WorkspaceRole;
  expiresAt: Date;
}
export interface MembersData {
  people: WorkspaceMember[];
  pending: PendingInvitation[];
  enabled: boolean;
}
export type InvitationInspection =
  | { status: 'invalid' }
  | { status: 'wrong-account' }
  | { status: 'gate' }
  | {
      status: 'ready';
      workspaceName: string;
      email: string;
      role: WorkspaceRole;
      signedIn: boolean;
    };
export interface InvitationAcceptance {
  status: 'ok' | 'invalid' | 'wrong-account' | 'sign-in' | 'gate' | 'busy';
}

export type MemberChange = z.infer<typeof memberChangeSchema>;

export type AddressClass = (typeof ADDRESS_CLASSES)[number];
export type OutboundScheme = (typeof OUTBOUND_SCHEMES)[number];
export type OutboundScopeKind = (typeof OUTBOUND_SCOPE_KINDS)[number];
export type OutboundScope =
  { kind: 'workspace'; workspaceId: string } | { kind: 'instance' };
export interface OutboundException {
  scope: OutboundScope;
  scheme: OutboundScheme;
  host: string;
  port: number;
  address: string;
  cidr?: string;
  smtpTls?: SmtpTlsMode;
}
export type SmtpTlsMode = (typeof SMTP_TLS_MODES)[number];
export interface SmtpSocketOptions {
  scope: OutboundScope;
  loadPolicy: () => Promise<unknown>;
  host: string;
  port: number;
  signal: AbortSignal;
  resolve?: OutboundResolver;
}
export interface SmtpSocket {
  socket: Socket;
  tls: SmtpTlsMode;
}
export interface OutboundTarget {
  scheme: OutboundScheme;
  host: string;
  port: number;
  address: string;
}
export type OutboundDecision =
  { allowed: true; exception: boolean } | { allowed: false; reason: string };
export interface ResolvedAddress {
  address: string;
  family: number;
}
export type OutboundResolver = (host: string) => Promise<ResolvedAddress[]>;
export type OutboundPurpose = (typeof OUTBOUND_PURPOSES)[number];
export type PolicySnapshot = z.infer<typeof policySnapshotSchema>;
export type NetworkExceptionApproval = z.infer<
  typeof networkExceptionApprovalSchema
>;
export type NetworkExceptionRemoval = z.infer<
  typeof networkExceptionRemovalSchema
>;
export type NetworkExceptionOutcome =
  | { status: 'ok' | 'unchanged'; id: string }
  | {
      status:
        | 'invalid'
        | 'conflict'
        | 'password'
        | 'missing'
        | 'suspended'
        | 'exists';
    };
export type NetworkExceptionOperation =
  typeof NETWORK_EXCEPTION_APPROVED | typeof NETWORK_EXCEPTION_REMOVED;
export interface PolicyChange {
  actorUserId: string;
  operation: NetworkExceptionOperation;
  exceptionId: string;
}
export interface PolicyScopeLock {
  active: boolean;
  revision: number;
}
export type OutboundFetch = typeof globalThis.fetch;
export type OutboundRefusalKind = (typeof OUTBOUND_REFUSAL_KINDS)[number];
export type OutboundRefusalOutcome = `refused-${OutboundRefusalKind}`;
export interface PolicyFetchOptions {
  scope: OutboundScope;
  loadPolicy: () => Promise<unknown>;
  timeoutMs?: number;
  purpose?: OutboundPurpose;
  resolve?: OutboundResolver;
  ca?: string;
}
