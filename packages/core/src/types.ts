import type { Socket } from 'node:net';
import type { Redis } from 'ioredis';
import type { DestinationStream, Logger } from 'pino';
import type { z } from 'zod';

import type {
  OUTBOUND_PURPOSES,
  OUTBOUND_SCHEMES,
  ACCOUNT_MAIL_KINDS,
  ACCOUNT_MAIL_STATES,
  PAID_OPERATIONS,
  COST_BASES,
  RESERVATION_STATES,
  ACCOUNT_TOKEN_PURPOSES,
  SETUP_NOTICES,
  RECOVERY_NOTICES,
  BRIEF_QUIET_DAY_MODES,
  CAPABILITIES,
  CORE_LABELS,
  MENTION_STATES,
  INFRA_CONFIG_KEYS,
  KEYWORD_GROUPS,
  MCP_SCOPES,
  AUTH_RATE_OPERATIONS,
  WORKSPACE_ROLES,
  WORKSPACE_STATUSES,
  DELETE_BLOCKERS,
  PLAN_IDS,
  LIMITED_PLAN_IDS,
  DELIVERY_STATUSES,
  LLM_EFFORTS,
  LLM_PROVIDERS,
  LOG_FORMATS,
  LOG_LEVELS,
  QUEUE_NAMES,
  BATCH_FAMILIES,
  CLEANUP_MANUAL_REASONS,
  CLEANUP_OPERATIONS,
  CLEANUP_SOURCE_KINDS,
  CLEANUP_STATES,
  CLEANUP_UNCERTAIN_REASON,
  ABANDONED_EVIDENCE_ROLES,
  REMOVAL_EVIDENCE_REASONS,
  CONNECTION_REFRESH_STATES,
  DESTINATION_REQUEST_STATES,
  LINEAR_REFRESH_OUTCOMES,
  LINEAR_REQUEST_OPERATIONS,
  CONNECTION_STATES,
  EXECUTION_STATES,
  OAUTH_INTENT_STATES,
  OAUTH_PROVIDERS,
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
  issueMcpTokenSchema,
  superAdminMcpTokenSchema,
  revokeMcpTokenSchema,
  safeErrorDiagnosticSchema,
  networkExceptionApprovalSchema,
  networkExceptionRemovalSchema,
  oauthApplicationChangeSchema,
  oauthApplicationSecretsSchema,
  oauthIntentPayloadSchema,
  stagedConnectionSchema,
  connectionDetailsSchema,
  cleanupPayloadSchema,
  linearCredentialsSchema,
  linearReceiptSchema,
  linearPreviousCredentialsSchema,
  linearRouteOutputSchema,
  linearTeamDiscoverySchema,
  systemEmailSchema,
  memberChangeSchema,
  briefScheduleSchema,
  configSchema,
  adminLimitsSchema,
  adminSettingsSchema,
  planLimitsSchema,
  signupSettingsSchema,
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
export type MentionState = (typeof MENTION_STATES)[number];
export type KeywordGroup = (typeof KEYWORD_GROUPS)[number];
export type Sentiment = (typeof SENTIMENTS)[number];
export type QueueName = (typeof QUEUE_NAMES)[number];
export type BatchFamily = (typeof BATCH_FAMILIES)[number];
export type ExecutionState = (typeof EXECUTION_STATES)[number];
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];
export type ConnectionState = (typeof CONNECTION_STATES)[number];
export type ConnectionRefreshState = (typeof CONNECTION_REFRESH_STATES)[number];
export type DestinationRequestState =
  (typeof DESTINATION_REQUEST_STATES)[number];
export type AbandonedEvidenceRole = (typeof ABANDONED_EVIDENCE_ROLES)[number];
export type LinearRefreshOutcomeKind = (typeof LINEAR_REFRESH_OUTCOMES)[number];
export type LinearRequestOperation = (typeof LINEAR_REQUEST_OPERATIONS)[number];
export type CleanupSourceKind = (typeof CLEANUP_SOURCE_KINDS)[number];
export type RemovalEvidenceReason = (typeof REMOVAL_EVIDENCE_REASONS)[number];
export type CleanupOperation = (typeof CLEANUP_OPERATIONS)[number];
export type CleanupState = (typeof CLEANUP_STATES)[number];
export type CleanupReason =
  (typeof CLEANUP_MANUAL_REASONS)[number] | typeof CLEANUP_UNCERTAIN_REASON;
export type OAuthIntentState = (typeof OAUTH_INTENT_STATES)[number];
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
export type InfraEnvResult =
  { status: 'ok'; config: InfraConfig } | { status: 'refused'; reason: string };
export type RegionPack = z.infer<typeof regionPackSchema>;

export type Db = ReturnType<typeof createDb>;
export type Mention = typeof mentions.$inferSelect;
export type NewMention = typeof mentions.$inferInsert;
export type BriefQuietDay = (typeof BRIEF_QUIET_DAY_MODES)[number];
export type WorkspaceStatus = (typeof WORKSPACE_STATUSES)[number];
export type DeleteBlocker = (typeof DELETE_BLOCKERS)[number];
export type AccountDeleteOutcome =
  | { status: 'ok' | 'refused' | 'last-super-admin' | 'busy' }
  | { status: 'last-owner' | DeleteBlocker; workspace: string };
export type PlanId = (typeof PLAN_IDS)[number];
export type LimitedPlanId = (typeof LIMITED_PLAN_IDS)[number];
export type PlanLimits = z.infer<typeof planLimitsSchema>;
export type SignupSettings = Required<z.infer<typeof signupSettingsSchema>>;
export interface SignupRoom {
  signup: SignupSettings;
  room: boolean;
}
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];
export type AccountTokenPurpose = (typeof ACCOUNT_TOKEN_PURPOSES)[number];
export type AccountMailState = (typeof ACCOUNT_MAIL_STATES)[number];
export type AccountMailKind = (typeof ACCOUNT_MAIL_KINDS)[number];
export type PaidOperation = (typeof PAID_OPERATIONS)[number];
export type CostBasis = (typeof COST_BASES)[number];
export type ReservationState = (typeof RESERVATION_STATES)[number];
export type McpScope = (typeof MCP_SCOPES)[number];
export type AuthRateOperation = (typeof AUTH_RATE_OPERATIONS)[number];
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

export interface AdmissionCheck extends Record<string, unknown> {
  over: boolean;
  at: string;
}

export interface SampleDataRequest {
  workspaceId: string;
  now: Date;
  authorize: (tx: DbTransaction) => Promise<boolean>;
}

export interface ReservationRecovery {
  inspected: number;
  recovered: number;
  skipped: number;
}

export interface BudgetRequest {
  worstCaseUsd: number;
  queryKey: string;
  operation: PaidOperation;
}

export interface BudgetReservation {
  settle(
    actualUsd: number,
    basis: Exclude<CostBasis, 'recovered'>,
  ): Promise<BudgetStatus>;
  release(): Promise<void>;
  closeAfterFailure(failure: unknown, spentUsd: number): Promise<void>;
}

export interface BudgetGuard {
  reserve(request: BudgetRequest): Promise<BudgetReservation>;
}

export interface Spend {
  capUsd: number;
  spentUsd: number;
  perQuery: Record<string, number>;
  projectedUsd: number;
  recorded: boolean;
  estimatedUsd: number;
  reservedUsd: number;
}

export interface CapRule {
  defaultUsd: number;
  maxUsd: number;
}
export interface BudgetGuardOptions {
  db: Db;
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
export type ResetEligibility =
  { status: 'eligible'; revision: number } | { status: 'missing' | 'healthy' };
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
export type AdminLimits = z.infer<typeof adminLimitsSchema>;
export type AdminSettings = z.infer<typeof adminSettingsSchema>;
export type SystemEmail = z.infer<typeof systemEmailSchema>;
export type AdminValues = AdminSettings['values'];
export type AdminValueKey = keyof AdminValues;
export type AdminLimitChoices = AdminSettings['limits'];
export type AdminLimitKey = keyof AdminLimits;
export interface StepUpProof {
  userId: string;
  passwordHash: string;
}
export interface SystemEmailChange {
  settings: SystemEmail | null;
  password: string | null;
}
export interface AdminChange {
  revision: number;
  set: AdminValues;
  clear: AdminValueKey[];
  limits: AdminLimitChoices;
  clearLimits: AdminLimitKey[];
  email: SystemEmailChange | null;
  plans: AdminSettings['plans'] | null;
  signup: AdminSettings['signup'] | null;
}
export type AdminWriteOutcome =
  | {
      status:
        | 'ok'
        | 'unreadable'
        | 'conflict'
        | 'password'
        | 'no-key'
        | 'smtp-password';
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
  | {
      status: 'ok';
      config: Config;
      limits: AdminLimits;
      plan: PlanLimits | null;
      exceeded: string[];
    }
  | { status: 'invalid'; problems: string[] };
export type SettingsPlan =
  | { status: 'unreadable' }
  | { status: 'invalid' | 'limit' | 'smtp-password'; revision: number }
  | {
      status: 'ok';
      revision: number;
      split: SplitSettings;
      resolved: Extract<ResolvedConfig, { status: 'ok' }>;
      transition: SettingsTransition;
    };
export type AdminSettingsState =
  | { status: 'invalid'; revision: number }
  | {
      status: 'ok';
      settings: AdminSettings;
      revision: number;
      emailPasswordSaved: boolean;
    };
export type AdminConfig =
  | { status: 'ok'; config: Config; limits: AdminLimits }
  | { status: 'admin-invalid' };
export type WorkspaceConfig = Extract<EffectiveConfig, { revision: number }>;
export interface SplitSettings {
  secrets: WorkspaceSecrets;
  options: WorkspaceOptions;
}
export interface LimitedConfig {
  config: Config;
  limits: AdminLimits;
}
export type EffectiveConfig =
  | {
      status: 'ok';
      config: Config;
      limits: AdminLimits;
      plan: PlanLimits | null;
      revision: number;
    }
  | { status: 'admin-invalid' }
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
  | 'smtp-password'
  | 'password'
  | 'failed'
  | 'no-key';

export type DbTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];
export interface SettingsTransition {
  before: Config | null;
  after: Config;
  changed: SettingsKey[];
}
export interface SettingsWriteSteps {
  authorize: (tx: DbTransaction) => Promise<boolean>;
  apply?: (
    tx: DbTransaction,
    config: Config,
    limits: AdminLimits,
  ) => Promise<boolean>;
  approve?: (tx: DbTransaction, change: SettingsTransition) => Promise<boolean>;
}
export interface SettingsHealth {
  status: 'ok' | 'no-key' | 'locked' | 'damaged';
  revision: number;
  problems: string[];
}

export interface SessionPrincipal {
  kind: 'session';
  userId: string;
  sessionId: string;
  superAdmin: boolean;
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
export interface SetupNotice {
  kind: keyof typeof SETUP_NOTICES;
  code: string | null;
  issuedAt: Date | null;
  expiresAt: Date | null;
  keys: readonly string[];
}
export type SystemMailer =
  | { status: 'unset' | 'unusable' }
  | (SystemEmail & { status: 'ok'; password: string | undefined });
export interface ClaimedMail {
  id: string;
  claimedAt: Date;
}
export interface ResetMailDeps {
  db: Db;
  key: string | undefined;
  appUrl: string;
  now: () => Date;
  logger: Logger;
  send: (
    smtp: Extract<SystemMailer, { status: 'ok' }>,
    mail: ResetMail,
  ) => Promise<void>;
}
export interface VerifyMailDeps extends ResetMailDeps {
  rejected: (error: unknown) => boolean;
}
export interface ResetMail {
  to: string;
  link: string;
  expiresAt: Date;
}
export interface AccountUser {
  id: string;
  email: string;
}
export interface MintResetGrantRequest {
  userId: string;
  actorUserId: string | null;
  now: Date;
}
export interface QueueResetMailRequest {
  email: string;
  userId: string | null;
  requestedBy: string | null;
  now: Date;
}
export interface AdminAccountRequest {
  targetId: string;
  authorize: (tx: DbTransaction) => Promise<string | null>;
}
export interface AdminResetRequest extends AdminAccountRequest {
  key: string | undefined;
  appUrl: string;
}
export type AdminResetOutcome =
  | { status: 'sent' }
  | { status: 'link'; link: string }
  | {
      status: 'missing' | 'self' | 'password' | 'cooldown' | 'email-broken';
    };
export type AdminUnlockOutcome = 'ok' | 'missing' | 'password' | 'failed';
export type SuperAdminDemotion = 'ok' | 'last';
export type FirstOwnerState =
  'awaiting' | 'initialized' | 'ineligible' | 'missing';
export type ReissueOwnerLinkOutcome =
  | { status: 'issued'; token: string; expiresAt: Date }
  | {
      status: 'invalid' | 'password' | 'missing' | 'initialized' | 'ineligible';
    };
export interface OwnerInvitationRequest {
  workspaceId: string;
  email: string;
  issuer: string;
  now: Date;
}
export interface SuperAdminInputRequest {
  input: unknown;
  authorize: (tx: DbTransaction) => Promise<string | null>;
}
export type WorkspacePlanOutcome =
  | { status: 'ok' }
  | { status: 'invalid' | 'password' | 'missing' }
  | {
      status: 'over-limit';
      plan: PlanId;
      projects: number;
      keywords: number;
      limits: PlanLimits;
    };
export type CreateWorkspaceOutcome =
  | { status: 'joined'; workspaceId: string }
  | { status: 'invalid' | 'password' };
export interface SuperAdminRequest extends AdminAccountRequest {
  superAdmin: boolean;
}
export type SuperAdminOutcome =
  | 'ok'
  | 'unchanged'
  | 'missing'
  | 'password'
  | Exclude<SuperAdminDemotion, 'ok'>;
export interface SignInStatus {
  status: 'limited' | 'clear' | 'unavailable';
  until: Date;
}
export interface RecoveryNotice {
  kind: keyof typeof RECOVERY_NOTICES;
  version: number | null;
  code: string | null;
  expiresAt: Date | null;
}
export interface PasswordHasher {
  hash: (password: string) => Promise<string>;
  verify: (password: string, encoded: string) => Promise<boolean>;
}
export interface AccountsOptions {
  db: Db;
  redis: Redis;
  now: () => Date;
  namespace: string;
  logger?: Logger;
  key?: string;
  passwords?: PasswordHasher;
}
export interface McpTokensOptions extends AccountsOptions {
  env: EnvSource;
}
export interface McpTokenMetadata {
  id: string;
  workspaceId: string;
  createdBy: string;
  name: string;
  scopes: McpScope[];
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}
export type McpTokenIssueOutcome =
  | { status: 'issued'; token: string; metadata: McpTokenMetadata }
  | {
      status: 'refused' | 'password' | 'unavailable' | 'limit';
    };
export type McpTokenRevokeOutcome = 'refused' | 'missing' | 'ok';
export type SuperAdminMcpTokenOutcome =
  | { status: 'issued'; tokenId: string; expiresAt: Date }
  | { status: 'failed' | 'limit' }
  | { status: 'delivery-failed'; tokenId: string; revoked: boolean };
export interface AccountSession {
  token: string;
  expiresAt: Date;
}
export type SignupOutcome = 'sent' | 'closed' | 'full' | 'invalid' | 'limited';
export type VerifyEmailOutcome =
  'ok' | 'already' | 'invalid' | 'full' | 'limited';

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
}
export type InvitationInspection =
  | { status: 'invalid' }
  | { status: 'busy' }
  | { status: 'wrong-account' }
  | {
      status: 'ready';
      workspaceName: string;
      email: string;
      role: WorkspaceRole;
      signedIn: boolean;
    };
export interface InvitationAcceptance {
  status:
    | 'ok'
    | 'confirm'
    | 'no-email'
    | 'invalid'
    | 'wrong-account'
    | 'sign-in'
    | 'busy';
}

export type MemberChange = z.infer<typeof memberChangeSchema>;

export type AddressClass = (typeof ADDRESS_CLASSES)[number];
export type OutboundScheme = (typeof OUTBOUND_SCHEMES)[number];
export type OutboundScopeKind = (typeof OUTBOUND_SCOPE_KINDS)[number];
export type OutboundScope =
  { kind: 'workspace'; workspaceId: string } | { kind: 'admin' };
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

export type McpTokenGrant = z.infer<typeof issueMcpTokenSchema>;
export type McpTokenRevocation = z.infer<typeof revokeMcpTokenSchema>;
export type SafeErrorDiagnostic = z.infer<typeof safeErrorDiagnosticSchema>;

export type SuperAdminMcpTokenRequest = z.infer<
  typeof superAdminMcpTokenSchema
>;

export type OAuthApplicationSecrets = z.infer<
  typeof oauthApplicationSecretsSchema
>;
export type OAuthApplicationChange = z.infer<
  typeof oauthApplicationChangeSchema
>;
export interface OAuthApplicationSummary {
  provider: OAuthProvider;
  applicationId: string | null;
  revision: number | null;
  enabled: boolean;
  credentialError: boolean;
  status: 'missing' | 'saved' | 'locked' | 'invalid';
}
export type OAuthApplicationOutcome =
  | 'ok'
  | 'no-key'
  | 'password'
  | 'conflict'
  | 'incomplete'
  | 'confirm'
  | 'unreadable';
export type StagedConnection = z.infer<typeof stagedConnectionSchema>;
export type OAuthIntentPayload = z.infer<typeof oauthIntentPayloadSchema>;
export type ConnectStartOutcome =
  | { status: 'started'; url: string }
  | { status: 'no-key' | 'unavailable' | 'busy' | 'refused' };
export interface ConnectClaim {
  intentId: string;
  projectId: string;
  workspaceId: string;
  provider: OAuthProvider;
  executionToken: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  verifier: string | null;
}
export type ConnectClaimOutcome =
  | { status: 'claimed'; claim: ConnectClaim }
  | { status: 'denied'; projectId: string }
  | { status: 'refused' | 'expired' | 'failed' };
export type ConnectExchangeResult =
  | { kind: 'staged'; staged: StagedConnection }
  | { kind: 'rejected' }
  | { kind: 'uncertain' }
  | { kind: 'unstored'; staged: StagedConnection };
export type ConnectionDetails = z.infer<typeof connectionDetailsSchema>;
export type CleanupPayload = z.infer<typeof cleanupPayloadSchema>;
export type LinearCredentials = z.infer<typeof linearCredentialsSchema>;
export type LinearPreviousCredentials = z.infer<
  typeof linearPreviousCredentialsSchema
>;
export type LinearRouteOutput = z.infer<typeof linearRouteOutputSchema>;
export type LinearReceipt = z.infer<typeof linearReceiptSchema>;
export interface LinearPermit {
  requestId: string;
  owner: string;
  routeId: string;
  connectionId: string;
  generation: number;
  operation: LinearRequestOperation;
  dispatchBy: Date;
  authorization: string;
}
export type LinearAdmission =
  | { status: 'admitted'; permit: LinearPermit }
  | { status: 'withdrawn'; reason: LinearUnavailableReason };
export type LinearFinish =
  'finished' | 'fenced' | 'uncertain' | 'lost' | 'reconnect';
export interface AbandonRequest {
  routeId: string;
  projectId: string;
  workspaceId: string;
  actorId: string;
  acknowledged: boolean;
  authorizeConnected: (tx: DbTransaction) => Promise<boolean>;
}
export type AbandonOutcome =
  | 'abandoned'
  | 'unacknowledged'
  | 'missing'
  | 'refused'
  | 'not-closed'
  | 'not-unresolved'
  | 'unreadable';
export interface LinearAdmissionRequest {
  binding: LinearClaim['binding'];
  authorization: string;
  expiresAt: Date;
  operation: LinearRequestOperation;
  issueId: string | null;
  timeoutMs: number;
  authorize: (tx: DbTransaction) => Promise<boolean>;
}
export type LinearTeamDiscovery = z.infer<typeof linearTeamDiscoverySchema>;
export interface LinearTeamsPage {
  organization: { id: string; name: string };
  teams: { id: string; name: string }[];
  next: string | null;
}
export interface LinearRefreshGrant {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}
export type LinearRefreshOutcome =
  | {
      kind: 'granted';
      accessToken: string;
      refreshToken: string;
      expiresInSeconds: number;
      scopes: string[];
    }
  | { kind: 'grant-rejected' | 'client-rejected' | 'retry' | 'uncertain' };
export type LinearUnavailableReason =
  | 'gone'
  | 'workspace'
  | 'scope'
  | 'unreadable'
  | 'paused-app'
  | 'app-attention'
  | 'reconnect'
  | 'refresh-busy'
  | 'refresh-uncertain'
  | 'evidence-retained'
  | 'retry'
  | 'short-lifetime'
  | 'lost'
  | 'admission-closed'
  | 'request-busy'
  | 'abandoned';
export interface LinearBinding {
  routeId: string;
  projectId: string;
  workspaceId: string;
  teamId: string;
  connectionId: string | null;
  applicationId: string | null;
  generation: number | null;
  revision: number | null;
  applicationRevision: number | null;
}
export interface LinearClaim {
  binding: LinearBinding & {
    connectionId: string;
    applicationId: string;
    generation: number;
    revision: number;
    applicationRevision: number;
  };
  owner: string;
  grant: LinearRefreshGrant;
  current: LinearCredentials;
  currentExpiresAt: Date;
}
export interface LinearAccessRequest {
  routeId: string;
  projectId: string;
  workspaceId: string;
  now: () => Date;
  authorize: (tx: DbTransaction) => Promise<boolean>;
}
export type LinearAccessResult =
  | {
      status: 'ready';
      authorization: string;
      expiresAt: Date | null;
      binding: LinearBinding;
    }
  | { status: 'unavailable'; reason: LinearUnavailableReason };
export interface StagedIntentRequest {
  intentId: string;
  projectId: string;
  workspaceId: string;
  actorId: string;
  sessionId: string;
  selectedWorkspaceId: string;
  redirectUriFor: (provider: OAuthProvider) => string | null;
  now: Date;
}
export type ConnectedOutput =
  | { kind: 'slack' | 'discord'; webhookUrl: string }
  | { kind: 'linear'; teamId: string; connectionId: string };
export type TeamDiscoveryResult =
  | {
      status: 'ok';
      organizationName: string;
      teams: { id: string; name: string }[];
      more: boolean;
    }
  | {
      status:
        | 'missing'
        | 'unavailable'
        | 'changed'
        | 'expired'
        | 'complete'
        | 'too-many';
    };
export interface StagedConnectView {
  intentId: string;
  provider: OAuthProvider;
  account: string;
  target: string;
  expiresAt: Date;
  linearTeams: {
    teams: { id: string; name: string }[];
    more: boolean;
    fresh: boolean;
  } | null;
}
export type ConnectActivation =
  | { status: 'activated'; routeId: string; connectionId: string }
  | {
      status: 'missing' | 'expired' | 'unavailable' | 'unsupported' | 'changed';
    };
export interface CleanupClaim {
  id: string;
  workspaceId: string;
  executionToken: string;
  attempts: number;
  webhookId: string;
  webhookToken: string;
}
export type CleanupFinish =
  | { kind: 'succeeded' }
  | { kind: 'retry' }
  | { kind: 'manual'; reason: 'provider-refused' | 'scope-unavailable' }
  | { kind: 'uncertain' };
export interface CleanupView {
  id: string;
  provider: OAuthProvider;
  state: CleanupState;
  reason: CleanupReason | null;
  configurationUrl: string | null;
  target: string | null;
  createdAt: Date;
}
export interface CleanupCursor {
  createdAt: Date;
  id: string;
}
export interface CleanupPage {
  items: CleanupView[];
  next: CleanupCursor | null;
}
