import { sql, type SQL } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import {
  ACCOUNT_MAIL_KINDS,
  ACCOUNT_MAIL_STATES,
  MAX_BUDGET_MICROS,
  PAID_OPERATIONS,
  RESERVATION_STATES,
  ACCOUNT_TOKEN_PURPOSES,
  BATCH_FAMILIES,
  CLAIM_TOKEN_PURPOSES,
  DEFAULT_OUTBOUND_PORTS,
  EXECUTION_STATES,
  HELD_REASONS,
  MAX_TCP_PORT,
  MCP_SCOPES,
  CLEANUP_MANUAL_REASONS,
  CLEANUP_OPERATIONS,
  CLEANUP_SOURCE_KINDS,
  CLEANUP_STATES,
  CLEANUP_TARGET_MAX,
  CLEANUP_UNCERTAIN_REASON,
  CONNECTION_REFRESH_STATES,
  DESTINATION_REQUEST_STATES,
  LINEAR_REFRESH_OUTCOMES,
  LINEAR_REQUEST_OPERATIONS,
  CONNECTION_STATES,
  OAUTH_INTENT_STATES,
  OAUTH_PROVIDERS,
  OUTBOUND_SCHEMES,
  OUTBOUND_SCOPE_KINDS,
  RECOVERY_PURPOSE,
  USER_TOKEN_PURPOSES,
  PROJECT_JOB_KINDS,
  PROJECT_RUN_DISPOSITIONS,
  PROJECT_RUN_STATES,
  REMOVAL_EVIDENCE_REASONS,
  SMTP_TLS_MODES,
  WORKSPACE_ROLES,
  WORKSPACE_STATUSES,
  PLAN_IDS,
} from '../constants.ts';
import type {
  LinearRefreshOutcomeKind,
  DestinationRequestState,
  LinearRequestOperation,
  AccountMailKind,
  AccountMailState,
  BudgetProvider,
  CostBasis,
  PaidOperation,
  ReservationState,
  AccountTokenPurpose,
  BatchFamily,
  BriefQuietDay,
  OutboundScheme,
  CoreLabel,
  DeliveryStatus,
  ExecutionState,
  HeldReason,
  KeywordGroup,
  RouteMatch,
  McpScope,
  CleanupOperation,
  CleanupReason,
  CleanupSourceKind,
  CleanupState,
  ConnectionRefreshState,
  ConnectionState,
  OAuthIntentState,
  OAuthProvider,
  RemovalEvidenceReason,
  OutboundScopeKind,
  ProjectJobKind,
  ProjectRunDisposition,
  ProjectRunState,
  Sentiment,
  SmtpTlsMode,
  WorkspaceRole,
  WorkspaceStatus,
  PlanId,
} from '../types.ts';

const usd = () => numeric({ precision: 12, scale: 6, mode: 'number' });
const createdAt = () =>
  timestamp({ withTimezone: true }).notNull().defaultNow();
const literals = (values: readonly string[]): SQL =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));
const oneOf = (column: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${column} in (${literals(values)})`;

export const settings = pgTable('settings', {
  id: text().primaryKey(),
  value: text().notNull(),
  revision: integer().notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull(),
});

export const adminState = pgTable(
  'admin_state',
  {
    id: text().primaryKey(),
    bootstrapCompletedAt: timestamp({ withTimezone: true }),
    networkPolicyRevision: integer().notNull().default(0),
    setupSecretVersion: integer(),
    setupSecretDigest: text(),
    recoveryVersion: integer().notNull().default(0),
  },
  (t) => [
    check('admin_state_recovery_version', sql`${t.recoveryVersion} >= 0`),
    check(
      'admin_state_setup_secret_pair',
      sql`(${t.setupSecretVersion} is null) = (${t.setupSecretDigest} is null)`,
    ),
    check(
      'admin_state_setup_secret_version',
      sql`${t.setupSecretVersion} is null or ${t.setupSecretVersion} >= 1`,
    ),
    check(
      'admin_state_setup_secret_digest',
      sql`${t.setupSecretDigest} is null or ${t.setupSecretDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'admin_state_network_policy_revision',
      sql`${t.networkPolicyRevision} >= 0`,
    ),
  ],
);

export const adminSettings = pgTable('admin_settings', {
  id: text().primaryKey(),
  value: text().notNull(),
  secrets: text(),
  revision: integer().notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull(),
});

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    status: text().$type<WorkspaceStatus>().notNull().default('active'),
    plan: text().$type<PlanId>().notNull().default('unlimited'),
    networkPolicyRevision: integer().notNull().default(0),
    lastActiveAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    pausedAt: timestamp({ withTimezone: true }),
    deletedAt: timestamp({ withTimezone: true }),
    deletedBy: uuid().references((): AnyPgColumn => users.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
  },
  (t) => [
    check('workspaces_status', oneOf(t.status, WORKSPACE_STATUSES)),
    check(
      'workspaces_deleted',
      sql`(${t.status} = 'deleting') = (${t.deletedAt} is not null)`,
    ),
    check('workspaces_plan', oneOf(t.plan, PLAN_IDS)),
    check(
      'workspaces_network_policy_revision',
      sql`${t.networkPolicyRevision} >= 0`,
    ),
  ],
);

export const workspaceSettings = pgTable('workspace_settings', {
  workspaceId: uuid()
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  value: text().notNull(),
  options: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  revision: integer().notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull(),
  legacyContext: text(),
});

export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull(),
    passwordHash: text().notNull(),
    superAdmin: boolean().notNull().default(false),
    disabledAt: timestamp({ withTimezone: true }),
    passwordChangedAt: timestamp({ withTimezone: true }).notNull(),
    emailVerifiedAt: timestamp({ withTimezone: true }).defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('users_email_ci').on(sql`lower(${t.email})`)],
);

export const memberships = pgTable(
  'memberships',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    role: text().$type<WorkspaceRole>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.workspaceId] }),
    index('memberships_workspace').on(t.workspaceId),
    check('memberships_role', oneOf(t.role, WORKSPACE_ROLES)),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tokenDigest: text().notNull().unique(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index('sessions_user').on(t.userId)],
);

export const accountTokens = pgTable(
  'account_tokens',
  {
    id: uuid().primaryKey().defaultRandom(),
    purpose: text().$type<AccountTokenPurpose>().notNull(),
    tokenDigest: text().notNull().unique(),
    userId: uuid().references(() => users.id, { onDelete: 'cascade' }),
    invitationId: uuid().references(() => invitations.id, {
      onDelete: 'cascade',
    }),
    createdAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    consumedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    check('account_tokens_purpose', oneOf(t.purpose, ACCOUNT_TOKEN_PURPOSES)),
    check(
      'account_tokens_target',
      sql`(${oneOf(t.purpose, USER_TOKEN_PURPOSES)}) = (${t.userId} is not null)`,
    ),
    uniqueIndex('account_tokens_one_claim')
      .on(sql`(true)`)
      .where(
        sql`${oneOf(t.purpose, CLAIM_TOKEN_PURPOSES)} and ${t.consumedAt} is null and ${t.revokedAt} is null`,
      ),
    uniqueIndex('account_tokens_one_recovery')
      .on(sql`(true)`)
      .where(
        sql`${t.purpose} = ${literals([RECOVERY_PURPOSE])} and ${t.consumedAt} is null and ${t.revokedAt} is null`,
      ),
  ],
);

export const accountMail = pgTable(
  'account_mail',
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull(),
    userId: uuid().references(() => users.id, { onDelete: 'cascade' }),
    requestedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    requestedAt: timestamp({ withTimezone: true }).notNull(),
    invitationId: uuid().references(() => invitations.id, {
      onDelete: 'cascade',
    }),
    kind: text().$type<AccountMailKind>().notNull().default('reset'),
    state: text().$type<AccountMailState>().notNull(),
    claimedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    check('account_mail_state', oneOf(t.state, ACCOUNT_MAIL_STATES)),
    check('account_mail_kind', oneOf(t.kind, ACCOUNT_MAIL_KINDS)),
    check(
      'account_mail_lifecycle',
      sql`case ${t.state}
        when 'pending' then ${t.claimedAt} is null and ${t.finishedAt} is null
        when 'sending' then ${t.claimedAt} is not null and ${t.finishedAt} is null
        else ${t.claimedAt} is not null and ${t.finishedAt} is not null
      end`,
    ),
    uniqueIndex('account_mail_one_open')
      .on(sql`lower(${t.email})`, t.kind)
      .where(sql`${t.state} in ('pending', 'sending')`),
    index('account_mail_scan').on(t.state, t.requestedAt, t.id),
  ],
);

export const invitations = pgTable(
  'invitations',
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    email: text().notNull(),
    role: text().$type<WorkspaceRole>().notNull(),
    tokenDigest: text().notNull().unique(),
    invitedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    check('invitations_role', oneOf(t.role, WORKSPACE_ROLES)),
    uniqueIndex('invitations_one_open')
      .on(t.workspaceId, sql`lower(${t.email})`)
      .where(sql`${t.acceptedAt} is null and ${t.revokedAt} is null`),
  ],
);

export const mcpTokens = pgTable(
  'mcp_tokens',
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    createdBy: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    tokenDigest: text().notNull().unique(),
    scopes: jsonb().$type<McpScope[]>().notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastUsedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index('mcp_tokens_workspace').on(t.workspaceId),
    check(
      'mcp_tokens_scopes',
      sql`jsonb_typeof(${t.scopes}) = 'array' and ${t.scopes} <@ ${sql.raw(`'${JSON.stringify(MCP_SCOPES)}'`)}::jsonb`,
    ),
  ],
);

export const securityEvents = pgTable(
  'security_events',
  {
    id: uuid().primaryKey().defaultRandom(),
    at: timestamp({ withTimezone: true }).notNull(),
    actorUserId: uuid().references(() => users.id, { onDelete: 'set null' }),
    workspaceId: uuid().references(() => workspaces.id, {
      onDelete: 'set null',
    }),
    operation: text().notNull(),
    result: text().notNull(),
    targetType: text(),
    targetId: uuid(),
  },
  (t) => [
    index('security_events_workspace').on(t.workspaceId, t.at),
    check(
      'security_events_target',
      sql`(${t.targetType} is null) = (${t.targetId} is null)`,
    ),
  ],
);

export const networkExceptions = pgTable(
  'network_exceptions',
  {
    id: uuid().primaryKey().defaultRandom(),
    scope: text().$type<OutboundScopeKind>().notNull(),
    workspaceId: uuid().references(() => workspaces.id, {
      onDelete: 'cascade',
    }),
    scheme: text().$type<OutboundScheme>().notNull(),
    host: text().notNull(),
    port: integer().notNull(),
    address: text().notNull(),
    cidr: text(),
    smtpTls: text().$type<SmtpTlsMode>(),
    label: text().notNull(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    check('network_exceptions_scope', oneOf(t.scope, OUTBOUND_SCOPE_KINDS)),
    check(
      'network_exceptions_workspace',
      sql`(${t.scope} = 'workspace') = (${t.workspaceId} is not null)`,
    ),
    check('network_exceptions_scheme', oneOf(t.scheme, OUTBOUND_SCHEMES)),
    check(
      'network_exceptions_port',
      sql`${t.port} between 1 and ${sql.raw(String(MAX_TCP_PORT))}`,
    ),
    check(
      'network_exceptions_host',
      sql`${t.host} <> '' and ${t.host} = lower(${t.host}) and ${t.host} !~ '[*/@%[:space:]]|[.]$'`,
    ),
    check(
      'network_exceptions_smtp_tls',
      sql`(${t.smtpTls} is null or ${oneOf(t.smtpTls, SMTP_TLS_MODES)}) and (${t.smtpTls} is not null) = (${t.scheme} = 'smtp' and ${t.port} not in (${sql.raw(DEFAULT_OUTBOUND_PORTS.smtp.join(', '))}))`,
    ),
    unique('network_exceptions_target')
      .on(t.scope, t.workspaceId, t.scheme, t.host, t.port, t.address)
      .nullsNotDistinct(),
  ],
);

export const projects = pgTable(
  'projects',
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    website: text(),
    description: text().notNull(),
    xHandle: text(),
    packs: jsonb().$type<string[]>().notNull().default([]),
    keywords: jsonb().$type<string[]>().notNull().default([]),
    negativeKeywords: jsonb().$type<string[]>().notNull().default([]),
    founderHandles: jsonb().$type<string[]>().notNull().default([]),
    draft: boolean().notNull().default(false),
    sample: boolean().notNull().default(false),
    xCapUsd: usd(),
    llmBudgetUsd: usd(),
    briefTime: text(),
    briefTimezone: text(),
    briefQuietDay: text().$type<BriefQuietDay>(),
    suggestedAt: timestamp({ withTimezone: true }),
    deletedAt: timestamp({ withTimezone: true }),
    deletedBy: uuid().references((): AnyPgColumn => users.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    uniqueIndex('projects_one_draft')
      .on(t.workspaceId)
      .where(sql`${t.draft} and ${t.deletedAt} is null`),
    uniqueIndex('projects_one_sample')
      .on(t.workspaceId)
      .where(sql`${t.sample} and ${t.deletedAt} is null`),
    index('projects_workspace').on(t.workspaceId),
  ],
);

export const sources = pgTable('sources', {
  id: uuid().primaryKey().defaultRandom(),
  projectId: uuid()
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  type: text().notNull(),
  config: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  cursor: text(),
  pollIntervalMinutes: integer(),
  surgeUntil: timestamp({ withTimezone: true }),
  enabled: boolean().notNull().default(true),
  pollGeneration: integer().notNull().default(0),
});

export const mentions = pgTable(
  'mentions',
  {
    id: uuid().primaryKey().defaultRandom(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    sourceId: uuid().references(() => sources.id, { onDelete: 'set null' }),
    sourceType: text().notNull(),
    externalId: text().notNull(),
    url: text().notNull(),
    author: text(),
    text: text().notNull(),
    matchedKeywords: jsonb().$type<string[]>().notNull().default([]),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    foundAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    contentHash: text().notNull(),
    relevance: integer(),
    labelConfidence: doublePrecision(),
    label: text(),
    parentLabel: text().$type<CoreLabel>(),
    sentiment: text().$type<Sentiment>(),
    summary: text(),
    handled: boolean().notNull().default(false),
    dismissed: boolean().notNull().default(false),
    classifiedAt: timestamp({ withTimezone: true }),
    duplicateOf: uuid().references((): AnyPgColumn => mentions.id, {
      onDelete: 'set null',
    }),
    classifyBatchId: uuid(),
    classifyQueuedAt: timestamp({ withTimezone: true }),
    alertsBatchId: uuid(),
    alertsQueuedAt: timestamp({ withTimezone: true }),
    alertsSettledAt: timestamp({ withTimezone: true }),
    briefedAt: timestamp({ withTimezone: true }),
    classifyFailures: integer().notNull().default(0),
    classifyFailedBatch: uuid(),
    classifyHeldAt: timestamp({ withTimezone: true }),
    classifyHeldReason: text().$type<HeldReason>(),
    alertsFailures: integer().notNull().default(0),
    alertsFailedBatch: uuid(),
    alertsHeldAt: timestamp({ withTimezone: true }),
    alertsHeldReason: text().$type<HeldReason>(),
  },
  (t) => [
    check('mentions_classify_failures', sql`${t.classifyFailures} >= 0`),
    check('mentions_alerts_failures', sql`${t.alertsFailures} >= 0`),
    check(
      'mentions_classify_held',
      sql`(${t.classifyHeldAt} is null) = (${t.classifyHeldReason} is null) and (${t.classifyHeldReason} is null or ${oneOf(t.classifyHeldReason, HELD_REASONS)})`,
    ),
    check(
      'mentions_alerts_held',
      sql`(${t.alertsHeldAt} is null) = (${t.alertsHeldReason} is null) and (${t.alertsHeldReason} is null or ${oneOf(t.alertsHeldReason, HELD_REASONS)})`,
    ),
    unique('mentions_project_source_external_unique').on(
      t.projectId,
      t.sourceType,
      t.externalId,
    ),
    index('mentions_project_content_hash').on(t.projectId, t.contentHash),
    index('mentions_project_created_at').on(t.projectId, t.createdAt),
    index('mentions_project_found_at').on(t.projectId, t.foundAt),
    check(
      'mentions_one_triage_state',
      sql`not (${t.handled} and ${t.dismissed})`,
    ),
    index('mentions_text_search').using(
      'gin',
      sql`to_tsvector('simple', ${t.text})`,
    ),
  ],
);

export const routes = pgTable(
  'routes',
  {
    id: uuid().primaryKey().defaultRandom(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text(),
    match: jsonb().$type<RouteMatch>().notNull(),
    outputType: text().notNull(),
    outputConfig: text().notNull(),
    briefs: boolean().notNull().default(true),
    createdAt: timestamp({ withTimezone: true }).defaultNow(),
    connectionId: uuid(),
  },
  (t) => [
    unique('routes_id_project').on(t.id, t.projectId),
    unique('routes_connection').on(t.connectionId),
    foreignKey({
      name: 'routes_connection_project',
      columns: [t.connectionId, t.projectId],
      foreignColumns: [
        destinationConnections.id,
        destinationConnections.projectId,
      ],
    }).onDelete('restrict'),
  ],
);

export const oauthApplications = pgTable(
  'oauth_applications',
  {
    id: uuid().primaryKey().defaultRandom(),
    provider: text().$type<OAuthProvider>().notNull(),
    generation: integer().notNull(),
    revision: integer().notNull().default(1),
    isCurrent: boolean().notNull().default(true),
    enabled: boolean().notNull().default(false),
    secrets: text().notNull(),
    credentialErrorRevision: integer(),
    credentialErrorAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('oauth_applications_provider', oneOf(t.provider, OAUTH_PROVIDERS)),
    check('oauth_applications_generation', sql`${t.generation} >= 1`),
    check('oauth_applications_revision', sql`${t.revision} >= 1`),
    check(
      'oauth_applications_credential_error',
      sql`(${t.credentialErrorRevision} is null and ${t.credentialErrorAt} is null) or (${t.credentialErrorRevision} is not null and ${t.credentialErrorAt} is not null and ${t.credentialErrorRevision} >= 1 and ${t.credentialErrorRevision} <= ${t.revision})`,
    ),
    unique('oauth_applications_provider_generation').on(
      t.provider,
      t.generation,
    ),
    unique('oauth_applications_id_provider').on(t.id, t.provider),
    uniqueIndex('oauth_applications_current')
      .on(t.provider)
      .where(sql`${t.isCurrent}`),
  ],
);

export const destinationConnections = pgTable(
  'destination_connections',
  {
    id: uuid().primaryKey().defaultRandom(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    provider: text().$type<OAuthProvider>().notNull(),
    applicationId: uuid().notNull(),
    generation: integer().notNull().default(1),
    revision: integer().notNull().default(1),
    state: text().$type<ConnectionState>().notNull().default('active'),
    details: text().notNull(),
    credentials: text(),
    accessExpiresAt: timestamp({ withTimezone: true }),
    previousCredentials: text(),
    previousCredentialsExpiresAt: timestamp({ withTimezone: true }),
    refreshState: text()
      .$type<ConnectionRefreshState>()
      .notNull()
      .default('idle'),
    refreshToken: uuid(),
    refreshStartedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    disconnectedAt: timestamp({ withTimezone: true }),
    admissionClosedAt: timestamp({ withTimezone: true }),
    admissionClosedRevision: integer(),
    refreshClaimRevision: integer(),
    abandonedAt: timestamp({ withTimezone: true }),
    abandonedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    check(
      'destination_connections_provider',
      oneOf(t.provider, OAUTH_PROVIDERS),
    ),
    check('destination_connections_state', oneOf(t.state, CONNECTION_STATES)),
    check(
      'destination_connections_refresh_state',
      oneOf(t.refreshState, CONNECTION_REFRESH_STATES),
    ),
    check('destination_connections_generation', sql`${t.generation} >= 1`),
    check('destination_connections_revision', sql`${t.revision} >= 1`),
    check(
      'destination_connections_credentials_pair',
      sql`(${t.credentials} is null) = (${t.accessExpiresAt} is null) and (${t.previousCredentials} is null) = (${t.previousCredentialsExpiresAt} is null)`,
    ),
    check(
      'destination_connections_linear_credentials',
      sql`${t.provider} <> 'linear' or ${t.state} = 'disconnected' or ${t.credentials} is not null`,
    ),
    check(
      'destination_connections_webhook_only',
      sql`${t.provider} = 'linear' or (${t.credentials} is null and ${t.previousCredentials} is null and ${t.refreshState} = 'idle')`,
    ),
    check(
      'destination_connections_refresh_claim',
      sql`(${t.refreshState} = 'idle' and ${t.refreshToken} is null and ${t.refreshStartedAt} is null) or (${t.refreshState} <> 'idle' and ${t.refreshToken} is not null and ${t.refreshStartedAt} is not null and ${t.provider} = 'linear' and ${t.state} = 'active')`,
    ),
    check(
      'destination_connections_refresh_claim_revision',
      sql`(${t.refreshState} = 'idle' and ${t.refreshClaimRevision} is null) or (${t.refreshState} <> 'idle' and ${t.refreshClaimRevision} is not null and ${t.refreshClaimRevision} >= 1)`,
    ),
    check(
      'destination_connections_abandoned',
      sql`${t.abandonedAt} is null or (${t.state} = 'disconnected' and ${t.admissionClosedAt} is not null)`,
    ),
    check(
      'destination_connections_admission_closed',
      sql`(${t.admissionClosedAt} is null) = (${t.admissionClosedRevision} is null)`,
    ),
    check(
      'destination_connections_disconnected',
      sql`(${t.state} = 'disconnected') = (${t.disconnectedAt} is not null)`,
    ),
    unique('destination_connections_id_project').on(t.id, t.projectId),
    foreignKey({
      name: 'destination_connections_application',
      columns: [t.applicationId, t.provider],
      foreignColumns: [oauthApplications.id, oauthApplications.provider],
    }).onDelete('restrict'),
    index('destination_connections_project').on(t.projectId, t.state),
    index('destination_connections_application').on(t.applicationId, t.state),
    index('destination_connections_uncertain')
      .on(t.updatedAt, t.id)
      .where(sql`${t.refreshState} = 'uncertain'`),
  ],
);

export const destinationRequests = pgTable(
  'destination_requests',
  {
    id: uuid().primaryKey().defaultRandom(),
    owner: uuid().notNull(),
    connectionId: uuid().notNull(),
    projectId: uuid().notNull(),
    routeId: uuid().notNull(),
    generation: integer().notNull(),
    connectionRevision: integer().notNull(),
    applicationId: uuid()
      .notNull()
      .references(() => oauthApplications.id, { onDelete: 'restrict' }),
    operation: text().$type<LinearRequestOperation>().notNull(),
    issueId: uuid(),
    state: text().$type<DestinationRequestState>().notNull(),
    admittedAt: timestamp({ withTimezone: true }).notNull(),
    deadlineAt: timestamp({ withTimezone: true }).notNull(),
    finishedAt: timestamp({ withTimezone: true }),
    result: jsonb(),
  },
  (t) => [
    check(
      'destination_requests_operation',
      oneOf(t.operation, LINEAR_REQUEST_OPERATIONS),
    ),
    check(
      'destination_requests_state',
      oneOf(t.state, DESTINATION_REQUEST_STATES),
    ),
    check('destination_requests_generation', sql`${t.generation} >= 1`),
    check(
      'destination_requests_connection_revision',
      sql`${t.connectionRevision} >= 1`,
    ),
    check(
      'destination_requests_issue',
      sql`(${t.operation} = 'team-test') = (${t.issueId} is null)`,
    ),
    check(
      'destination_requests_deadline',
      sql`${t.deadlineAt} > ${t.admittedAt}`,
    ),
    check(
      'destination_requests_finished',
      sql`(${t.state} = 'finished') = (${t.finishedAt} is not null)`,
    ),
    check(
      'destination_requests_result',
      sql`${t.state} = 'running' or ${t.result} is not null`,
    ),
    foreignKey({
      name: 'destination_requests_connection',
      columns: [t.connectionId, t.projectId],
      foreignColumns: [
        destinationConnections.id,
        destinationConnections.projectId,
      ],
    }).onDelete('restrict'),
    unique('destination_requests_id_connection').on(t.id, t.connectionId),
    uniqueIndex('destination_requests_unresolved')
      .on(t.connectionId)
      .where(sql`${t.state} in ('running', 'uncertain')`),
    index('destination_requests_due')
      .on(t.deadlineAt, t.id)
      .where(sql`${t.state} = 'running'`),
    index('destination_requests_retention')
      .on(t.finishedAt, t.id)
      .where(sql`${t.state} = 'finished'`),
  ],
);

export const destinationAbandonments = pgTable(
  'destination_abandonments',
  {
    id: uuid().primaryKey().defaultRandom(),
    connectionId: uuid().notNull(),
    projectId: uuid().notNull(),
    routeId: uuid().notNull(),
    actorUserId: uuid().references(() => users.id, { onDelete: 'set null' }),
    acknowledgedAt: timestamp({ withTimezone: true }).notNull(),
    generation: integer().notNull(),
    connectionRevision: integer().notNull(),
    admissionClosedRevision: integer().notNull(),
    applicationId: uuid()
      .notNull()
      .references(() => oauthApplications.id, { onDelete: 'restrict' }),
    refreshState: text().$type<ConnectionRefreshState>().notNull(),
    refreshOwner: uuid(),
    refreshStartedAt: timestamp({ withTimezone: true }),
    refreshClaimRevision: integer(),
    requestId: uuid(),
    requestState: text().$type<DestinationRequestState>(),
    requestOperation: text().$type<LinearRequestOperation>(),
    requestDeadlineAt: timestamp({ withTimezone: true }),
    lateRefreshOutcome: text().$type<LinearRefreshOutcomeKind>(),
    lateRefreshAt: timestamp({ withTimezone: true }),
    initialCurrent: text(),
    initialPrevious: text(),
    lateCurrent: text(),
    latePrevious: text(),
    credentialsDisposeAfter: timestamp({ withTimezone: true }).notNull(),
    credentialsDisposedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('destination_abandonments_connection').on(t.connectionId),
    foreignKey({
      name: 'destination_abandonments_connection_project',
      columns: [t.connectionId, t.projectId],
      foreignColumns: [
        destinationConnections.id,
        destinationConnections.projectId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'destination_abandonments_request',
      columns: [t.requestId, t.connectionId],
      foreignColumns: [
        destinationRequests.id,
        destinationRequests.connectionId,
      ],
    }).onDelete('restrict'),
    check(
      'destination_abandonments_revisions',
      sql`${t.generation} >= 1 and ${t.connectionRevision} >= 1 and ${t.admissionClosedRevision} >= 1`,
    ),
    check(
      'destination_abandonments_refresh_state',
      oneOf(t.refreshState, CONNECTION_REFRESH_STATES),
    ),
    check(
      'destination_abandonments_refresh',
      sql`(${t.refreshState} = 'idle' and ${t.refreshOwner} is null and ${t.refreshStartedAt} is null and ${t.refreshClaimRevision} is null) or (${t.refreshState} <> 'idle' and ${t.refreshOwner} is not null and ${t.refreshStartedAt} is not null and ${t.refreshClaimRevision} is not null and ${t.refreshClaimRevision} >= 1)`,
    ),
    check(
      'destination_abandonments_request_group',
      sql`(${t.requestId} is null and ${t.requestState} is null and ${t.requestOperation} is null and ${t.requestDeadlineAt} is null) or (${t.requestId} is not null and ${t.requestState} is not null and ${t.requestOperation} is not null and ${t.requestDeadlineAt} is not null)`,
    ),
    check(
      'destination_abandonments_request_state',
      sql`${t.requestState} is null or ${t.requestState} in ('running', 'uncertain')`,
    ),
    check(
      'destination_abandonments_request_operation',
      sql`${t.requestOperation} is null or ${oneOf(t.requestOperation, LINEAR_REQUEST_OPERATIONS)}`,
    ),
    check(
      'destination_abandonments_late_outcome',
      sql`${t.lateRefreshOutcome} is null or ${oneOf(t.lateRefreshOutcome, LINEAR_REFRESH_OUTCOMES)}`,
    ),
    check(
      'destination_abandonments_late_pair',
      sql`(${t.lateRefreshOutcome} is null) = (${t.lateRefreshAt} is null)`,
    ),
    check(
      'destination_abandonments_late_needs_claim',
      sql`${t.lateRefreshOutcome} is null or ${t.refreshState} <> 'idle'`,
    ),
    check(
      'destination_abandonments_dispose_after',
      sql`${t.credentialsDisposeAfter} > ${t.acknowledgedAt}`,
    ),
    check(
      'destination_abandonments_disposed',
      sql`${t.credentialsDisposedAt} is null or (${t.initialCurrent} is null and ${t.initialPrevious} is null and ${t.lateCurrent} is null and ${t.latePrevious} is null)`,
    ),
  ],
);

export const destinationRemovalEvidence = pgTable(
  'destination_removal_evidence',
  {
    id: uuid().primaryKey().defaultRandom(),
    connectionId: uuid().notNull(),
    projectId: uuid().notNull(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: 'restrict' }),
    routeId: uuid().notNull(),
    provider: text().$type<OAuthProvider>().notNull(),
    applicationId: uuid()
      .notNull()
      .references(() => oauthApplications.id, { onDelete: 'restrict' }),
    generation: integer().notNull(),
    reason: text().$type<RemovalEvidenceReason>().notNull(),
    actorUserId: uuid().references(() => users.id, { onDelete: 'set null' }),
    removedAt: timestamp({ withTimezone: true }).notNull(),
    routeOutput: text(),
    credentials: text(),
    accessExpiresAt: timestamp({ withTimezone: true }),
    previousCredentials: text(),
    previousCredentialsExpiresAt: timestamp({ withTimezone: true }),
    disposeAfter: timestamp({ withTimezone: true }).notNull(),
    disposedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('destination_removal_evidence_connection').on(t.connectionId),
    foreignKey({
      name: 'destination_removal_evidence_connection_project',
      columns: [t.connectionId, t.projectId],
      foreignColumns: [
        destinationConnections.id,
        destinationConnections.projectId,
      ],
    }).onDelete('restrict'),
    check(
      'destination_removal_evidence_provider',
      oneOf(t.provider, OAUTH_PROVIDERS),
    ),
    check(
      'destination_removal_evidence_reason',
      oneOf(t.reason, REMOVAL_EVIDENCE_REASONS),
    ),
    check('destination_removal_evidence_generation', sql`${t.generation} >= 1`),
    check(
      'destination_removal_evidence_dispose_after',
      sql`${t.disposeAfter} > ${t.removedAt}`,
    ),
    check(
      'destination_removal_evidence_linear_only',
      sql`${t.provider} = 'linear' or (${t.credentials} is null and ${t.previousCredentials} is null)`,
    ),
    check(
      'destination_removal_evidence_expiries',
      sql`(${t.credentials} is null or ${t.accessExpiresAt} is not null) and (${t.previousCredentials} is null or ${t.previousCredentialsExpiresAt} is not null)`,
    ),
    check(
      'destination_removal_evidence_disposed',
      sql`(${t.disposedAt} is null and ${t.routeOutput} is not null) or (${t.disposedAt} is not null and ${t.routeOutput} is null and ${t.credentials} is null and ${t.previousCredentials} is null)`,
    ),
  ],
);

export const providerCleanup = pgTable(
  'provider_cleanup',
  {
    id: uuid().primaryKey().defaultRandom(),
    provider: text().$type<OAuthProvider>().notNull(),
    applicationId: uuid().notNull(),
    projectId: uuid().references(() => projects.id, { onDelete: 'set null' }),
    sourceKind: text().$type<CleanupSourceKind>().notNull(),
    sourceId: uuid().notNull(),
    sourceGeneration: integer().notNull(),
    operation: text().$type<CleanupOperation>().notNull(),
    state: text().$type<CleanupState>().notNull().default('pending'),
    payload: text(),
    executionToken: uuid(),
    startedAt: timestamp({ withTimezone: true }),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    reason: text().$type<CleanupReason>(),
    target: text(),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    check('provider_cleanup_provider', oneOf(t.provider, OAUTH_PROVIDERS)),
    check(
      'provider_cleanup_source_kind',
      oneOf(t.sourceKind, CLEANUP_SOURCE_KINDS),
    ),
    check('provider_cleanup_operation', oneOf(t.operation, CLEANUP_OPERATIONS)),
    check('provider_cleanup_state', oneOf(t.state, CLEANUP_STATES)),
    check(
      'provider_cleanup_source_generation',
      sql`${t.sourceGeneration} >= 1`,
    ),
    check('provider_cleanup_attempts', sql`${t.attempts} >= 0`),
    check('provider_cleanup_expiry', sql`${t.expiresAt} > ${t.createdAt}`),
    check(
      'provider_cleanup_target',
      sql`${t.target} is null or char_length(${t.target}) <= ${sql.raw(String(CLEANUP_TARGET_MAX))}`,
    ),
    check(
      'provider_cleanup_operation_provider',
      sql`(${t.operation} = 'slack-manual' and ${t.provider} = 'slack') or (${t.operation} = 'discord-webhook-delete' and ${t.provider} = 'discord') or (${t.operation} = 'linear-revoke' and ${t.provider} = 'linear')`,
    ),
    check(
      'provider_cleanup_execution',
      sql`(${t.state} in ('running', 'uncertain') and ${t.executionToken} is not null and ${t.startedAt} is not null) or (${t.state} not in ('running', 'uncertain') and ${t.executionToken} is null and ${t.startedAt} is null)`,
    ),
    check(
      'provider_cleanup_finished',
      sql`(${t.finishedAt} is not null) = (${t.state} in ('succeeded', 'manual'))`,
    ),
    check(
      'provider_cleanup_next_attempt',
      sql`${t.nextAttemptAt} is null or ${t.state} = 'pending'`,
    ),
    check(
      'provider_cleanup_payload',
      sql`(${t.state} not in ('pending', 'running', 'uncertain') or ${t.payload} is not null) and (${t.state} <> 'succeeded' or ${t.payload} is null)`,
    ),
    check(
      'provider_cleanup_reason',
      sql`(${t.state} in ('pending', 'running', 'succeeded') and ${t.reason} is null) or (${t.state} = 'manual' and ${t.reason} is not null and ${oneOf(t.reason, CLEANUP_MANUAL_REASONS)}) or (${t.state} = 'uncertain' and ${t.reason} is not null and ${oneOf(t.reason, [CLEANUP_UNCERTAIN_REASON])})`,
    ),
    unique('provider_cleanup_source').on(
      t.sourceKind,
      t.sourceId,
      t.sourceGeneration,
      t.operation,
    ),
    foreignKey({
      name: 'provider_cleanup_application',
      columns: [t.applicationId, t.provider],
      foreignColumns: [oauthApplications.id, oauthApplications.provider],
    }).onDelete('restrict'),
    index('provider_cleanup_runnable').on(t.state, t.nextAttemptAt, t.id),
    index('provider_cleanup_project').on(t.projectId, t.state),
    index('provider_cleanup_application').on(t.applicationId, t.state),
    index('provider_cleanup_deadline').on(t.expiresAt, t.id),
  ],
);

export const oauthIntents = pgTable(
  'oauth_intents',
  {
    id: uuid().primaryKey().defaultRandom(),
    stateDigest: text().notNull().unique(),
    applicationId: uuid()
      .notNull()
      .references(() => oauthApplications.id, { onDelete: 'restrict' }),
    applicationRevision: integer().notNull(),
    actorId: uuid().references(() => users.id, { onDelete: 'set null' }),
    sessionId: uuid().references(() => sessions.id, { onDelete: 'set null' }),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    routeId: uuid().notNull(),
    existingRouteId: uuid(),
    routeFingerprint: text(),
    redirectUri: text().notNull(),
    state: text().$type<OAuthIntentState>().notNull().default('pending'),
    executionToken: uuid(),
    payload: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    stagedExpiresAt: timestamp({ withTimezone: true }),
    grantDisposeAfter: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('oauth_intents_state', oneOf(t.state, OAUTH_INTENT_STATES)),
    check(
      'oauth_intents_application_revision',
      sql`${t.applicationRevision} >= 1`,
    ),
    check(
      'oauth_intents_state_digest',
      sql`${t.stateDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'oauth_intents_route_fingerprint',
      sql`${t.routeFingerprint} is null or ${t.routeFingerprint} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'oauth_intents_existing_route',
      sql`(${t.existingRouteId} is null) = (${t.routeFingerprint} is null) and (${t.existingRouteId} is null or ${t.routeId} = ${t.existingRouteId})`,
    ),
    check(
      'oauth_intents_execution_token',
      sql`(${t.executionToken} is not null) = (${t.state} in ('exchanging', 'uncertain'))`,
    ),
    check('oauth_intents_expiry', sql`${t.expiresAt} > ${t.createdAt}`),
    check(
      'oauth_intents_staged_expiry',
      sql`(${t.stagedExpiresAt} is null or ${t.stagedExpiresAt} > ${t.createdAt}) and (${t.state} not in ('staged', 'activated') or ${t.stagedExpiresAt} is not null) and (${t.state} not in ('pending', 'exchanging', 'uncertain') or ${t.stagedExpiresAt} is null)`,
    ),
    check(
      'oauth_intents_retained_grant',
      sql`${t.grantDisposeAfter} is null or ${t.state} = 'uncertain'`,
    ),
    foreignKey({
      name: 'oauth_intents_existing_route_project',
      columns: [t.existingRouteId, t.projectId],
      foreignColumns: [routes.id, routes.projectId],
    }).onDelete('restrict'),
    index('oauth_intents_disposition').on(t.projectId, t.state, t.expiresAt),
    index('oauth_intents_pending').on(
      t.actorId,
      t.projectId,
      t.applicationId,
      t.state,
    ),
    index('oauth_intents_session').on(t.sessionId),
  ],
);

export const batchExecutions = pgTable(
  'batch_executions',
  {
    family: text().$type<BatchFamily>().notNull(),
    batchId: uuid().notNull(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    generation: integer().notNull(),
    token: uuid().notNull(),
    state: text().$type<ExecutionState>().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.family, t.batchId] }),
    check('batch_executions_family', oneOf(t.family, BATCH_FAMILIES)),
    check('batch_executions_state', oneOf(t.state, EXECUTION_STATES)),
    check('batch_executions_generation', sql`${t.generation} >= 1`),
    index('batch_executions_state_updated').on(t.state, t.updatedAt),
  ],
);

export const projectJobHeads = pgTable(
  'project_job_heads',
  {
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    kind: text().$type<ProjectJobKind>().notNull(),
    nextGeneration: integer().notNull().default(1),
    failures: integer().notNull().default(0),
    lastFailedGeneration: integer().notNull().default(0),
    blockedAt: timestamp({ withTimezone: true }),
    blockedReason: text().$type<HeldReason>(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.kind] }),
    check('project_job_heads_kind', oneOf(t.kind, PROJECT_JOB_KINDS)),
    check('project_job_heads_failures', sql`${t.failures} >= 0`),
    check(
      'project_job_heads_generations',
      sql`${t.nextGeneration} >= 1 and ${t.lastFailedGeneration} >= 0`,
    ),
    check(
      'project_job_heads_blocked',
      sql`(${t.blockedAt} is null) = (${t.blockedReason} is null) and (${t.blockedReason} is null or ${oneOf(t.blockedReason, HELD_REASONS)})`,
    ),
  ],
);

export const projectJobRuns = pgTable(
  'project_job_runs',
  {
    occurrenceId: text().primaryKey(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    kind: text().$type<ProjectJobKind>().notNull(),
    generation: integer().notNull(),
    token: uuid(),
    state: text().$type<ProjectRunState>().notNull(),
    disposition: text().$type<ProjectRunDisposition>(),
    failedAt: timestamp({ withTimezone: true }),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    check('project_job_runs_kind', oneOf(t.kind, PROJECT_JOB_KINDS)),
    check('project_job_runs_state', oneOf(t.state, PROJECT_RUN_STATES)),
    check(
      'project_job_runs_disposition',
      sql`${t.disposition} is null or ${oneOf(t.disposition, PROJECT_RUN_DISPOSITIONS)}`,
    ),
    check('project_job_runs_generation', sql`${t.generation} >= 1`),
    index('project_job_runs_project_kind').on(
      t.projectId,
      t.kind,
      t.generation,
    ),
    index('project_job_runs_state_updated').on(t.state, t.updatedAt),
  ],
);

export const deliveries = pgTable(
  'deliveries',
  {
    id: uuid().primaryKey().defaultRandom(),
    routeId: uuid()
      .notNull()
      .references(() => routes.id, { onDelete: 'cascade' }),
    mentionId: uuid()
      .notNull()
      .references(() => mentions.id, { onDelete: 'cascade' }),
    status: text().$type<DeliveryStatus>().notNull(),
    attempts: integer().notNull().default(1),
    lastError: text(),
    externalUrl: text(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [unique('deliveries_route_mention_unique').on(t.routeId, t.mentionId)],
);

export const spikes = pgTable('spikes', {
  id: uuid().primaryKey().defaultRandom(),
  projectId: uuid()
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  detectedAt: timestamp({ withTimezone: true }).notNull(),
  cooldownUntil: timestamp({ withTimezone: true }).notNull(),
  alert: jsonb().notNull(),
});

export const spikeDeliveries = pgTable(
  'spike_deliveries',
  {
    id: uuid().primaryKey().defaultRandom(),
    spikeId: uuid()
      .notNull()
      .references(() => spikes.id, { onDelete: 'cascade' }),
    routeId: uuid()
      .notNull()
      .references(() => routes.id, { onDelete: 'cascade' }),
    status: text().$type<DeliveryStatus>().notNull(),
    attempts: integer().notNull().default(1),
    lastError: text(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    unique('spike_deliveries_spike_route_unique').on(t.spikeId, t.routeId),
  ],
);

export const runs = pgTable('runs', {
  id: uuid().primaryKey().defaultRandom(),
  sourceId: uuid()
    .notNull()
    .references(() => sources.id, { onDelete: 'cascade' }),
  startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp({ withTimezone: true }),
  fetched: integer().notNull().default(0),
  inserted: integer().notNull().default(0),
  costUsd: usd().notNull().default(0),
  error: text(),
});

export const budgets = pgTable(
  'budgets',
  {
    id: uuid().primaryKey().defaultRandom(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    provider: text().$type<'x' | 'llm'>().notNull(),
    month: text().notNull(),
    capUsd: usd().notNull(),
    spentUsd: numeric({ mode: 'number' }).notNull().default(0),
    perQuery: jsonb().$type<Record<string, number>>().notNull().default({}),
  },
  (t) => [
    unique('budgets_project_provider_month_unique').on(
      t.projectId,
      t.provider,
      t.month,
    ),
  ],
);

const micros = (column: AnyPgColumn) =>
  sql`${column} >= 0 and ${column} <= ${sql.raw(String(MAX_BUDGET_MICROS))}`;

export const budgetReservations = pgTable(
  'budget_reservations',
  {
    id: uuid().primaryKey(),
    projectId: uuid().notNull(),
    provider: text().$type<BudgetProvider>().notNull(),
    month: text().notNull(),
    operation: text().$type<PaidOperation>().notNull(),
    queryKey: text().notNull(),
    worstMicros: bigint({ mode: 'number' }).notNull(),
    state: text().$type<ReservationState>().notNull(),
    basis: text().$type<CostBasis>(),
    countedMicros: bigint({ mode: 'number' }),
    actualMicros: bigint({ mode: 'number' }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    recoverAfter: timestamp({ withTimezone: true }).notNull(),
    closedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      columns: [t.projectId, t.provider, t.month],
      foreignColumns: [budgets.projectId, budgets.provider, budgets.month],
    }).onDelete('cascade'),
    check('budget_reservations_provider', oneOf(t.provider, ['x', 'llm'])),
    check(
      'budget_reservations_month',
      sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
    check('budget_reservations_operation', oneOf(t.operation, PAID_OPERATIONS)),
    check('budget_reservations_state', oneOf(t.state, RESERVATION_STATES)),
    check('budget_reservations_worst', micros(t.worstMicros)),
    check(
      'budget_reservations_amounts',
      sql`(${t.countedMicros} is null or (${micros(t.countedMicros)})) and (${t.actualMicros} is null or (${micros(t.actualMicros)}))`,
    ),
    check(
      'budget_reservations_deadline',
      sql`${t.recoverAfter} > ${t.createdAt}`,
    ),
    check(
      'budget_reservations_lifecycle',
      sql`case
        when ${t.state} = 'open' then ${t.basis} is null and ${t.countedMicros} is null and ${t.actualMicros} is null and ${t.closedAt} is null
        when ${t.state} = 'released' then ${t.closedAt} is not null and ${t.basis} is null and ${t.countedMicros} is null and ${t.actualMicros} is null
        when ${t.state} = 'settled' then ${t.closedAt} is not null and ${t.countedMicros} is not null and ${t.basis} is not null and (
          (${t.basis} in ('reported', 'conservative') and ${t.actualMicros} is not null and ${t.actualMicros} = ${t.countedMicros})
          or (${t.basis} = 'recovered' and (${t.actualMicros} is null or (${t.actualMicros} is not null and ${t.countedMicros} >= ${t.actualMicros})))
        )
        else false
      end`,
    ),
    index('budget_reservations_open')
      .on(t.projectId, t.provider, t.month)
      .where(sql`${t.state} = 'open'`),
    index('budget_reservations_recovery')
      .on(t.recoverAfter)
      .where(sql`${t.state} = 'open'`),
  ],
);

export const briefs = pgTable(
  'briefs',
  {
    id: uuid().primaryKey().defaultRandom(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    date: date().notNull(),
    body: text().notNull(),
    data: jsonb().notNull(),
    destinations: jsonb().$type<string[]>().notNull().default([]),
    sentTo: jsonb().$type<string[]>().notNull().default([]),
    rejectedTo: jsonb().$type<string[]>().notNull().default([]),
  },
  (t) => [unique('briefs_project_date_unique').on(t.projectId, t.date)],
);

export const keywordSuggestions = pgTable(
  'keyword_suggestions',
  {
    id: uuid().primaryKey().defaultRandom(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    term: text().notNull(),
    group: text().$type<KeywordGroup>().notNull(),
    position: integer(),
    estMonthlyCost: usd(),
    status: text()
      .$type<'pending' | 'accepted' | 'dismissed'>()
      .notNull()
      .default('pending'),
    evidence: jsonb().$type<string[]>(),
    suggestedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('keyword_suggestions_project_term_unique').on(t.projectId, t.term),
  ],
);

export const labelCorrections = pgTable('label_corrections', {
  id: uuid().primaryKey().defaultRandom(),
  mentionId: uuid()
    .notNull()
    .references(() => mentions.id, { onDelete: 'cascade' }),
  fromLabel: text(),
  fromParentLabel: text().$type<CoreLabel>(),
  toLabel: text().notNull(),
  toParentLabel: text().$type<CoreLabel>().notNull(),
  correctedAt: timestamp({ withTimezone: true }).notNull(),
  correctedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
});
