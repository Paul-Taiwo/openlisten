import { sql, type SQL } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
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
  ACCOUNT_TOKEN_PURPOSES,
  BATCH_FAMILIES,
  CLAIM_TOKEN_PURPOSES,
  DEFAULT_OUTBOUND_PORTS,
  EXECUTION_STATES,
  HELD_REASONS,
  MAX_TCP_PORT,
  MCP_SCOPES,
  OUTBOUND_SCHEMES,
  OUTBOUND_SCOPE_KINDS,
  PASSWORD_RESET_PURPOSE,
  PROJECT_JOB_KINDS,
  PROJECT_RUN_DISPOSITIONS,
  PROJECT_RUN_STATES,
  SMTP_TLS_MODES,
  WORKSPACE_ROLES,
  WORKSPACE_STATUSES,
} from '../constants.ts';
import type {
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
  OutboundScopeKind,
  ProjectJobKind,
  ProjectRunDisposition,
  ProjectRunState,
  Sentiment,
  SmtpTlsMode,
  WorkspaceRole,
  WorkspaceStatus,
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

export const instanceState = pgTable(
  'instance_state',
  {
    id: text().primaryKey(),
    bootstrapCompletedAt: timestamp({ withTimezone: true }),
    networkPolicyRevision: integer().notNull().default(0),
  },
  (t) => [
    check(
      'instance_state_network_policy_revision',
      sql`${t.networkPolicyRevision} >= 0`,
    ),
  ],
);

export const instanceSettings = pgTable('instance_settings', {
  id: text().primaryKey(),
  value: text().notNull(),
  secrets: text(),
  revision: integer().notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull(),
  envImportedAt: timestamp({ withTimezone: true }),
});

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    status: text().$type<WorkspaceStatus>().notNull().default('active'),
    networkPolicyRevision: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    check('workspaces_status', oneOf(t.status, WORKSPACE_STATUSES)),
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
    operator: boolean().notNull().default(false),
    disabledAt: timestamp({ withTimezone: true }),
    passwordChangedAt: timestamp({ withTimezone: true }).notNull(),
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
    createdAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    consumedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    check('account_tokens_purpose', oneOf(t.purpose, ACCOUNT_TOKEN_PURPOSES)),
    check(
      'account_tokens_target',
      sql`(${t.purpose} = ${literals([PASSWORD_RESET_PURPOSE])}) = (${t.userId} is not null)`,
    ),
    uniqueIndex('account_tokens_one_claim')
      .on(sql`(true)`)
      .where(
        sql`${oneOf(t.purpose, CLAIM_TOKEN_PURPOSES)} and ${t.consumedAt} is null and ${t.revokedAt} is null`,
      ),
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
    xCapUsd: usd(),
    llmBudgetUsd: usd(),
    briefTime: text(),
    briefTimezone: text(),
    briefQuietDay: text().$type<BriefQuietDay>(),
    suggestedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('projects_one_draft')
      .on(t.workspaceId)
      .where(sql`${t.draft}`),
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
    contentHash: text().notNull(),
    relevance: integer(),
    labelConfidence: doublePrecision(),
    label: text(),
    parentLabel: text().$type<CoreLabel>(),
    sentiment: text().$type<Sentiment>(),
    summary: text(),
    handled: boolean().notNull().default(false),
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
    index('mentions_text_search').using(
      'gin',
      sql`to_tsvector('simple', ${t.text})`,
    ),
  ],
);

export const routes = pgTable('routes', {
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
});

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
    spentUsd: usd().notNull().default(0),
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
