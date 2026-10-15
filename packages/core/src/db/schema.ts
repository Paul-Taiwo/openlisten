import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import type {
  BriefQuietDay,
  CoreLabel,
  DeliveryStatus,
  KeywordGroup,
  RouteMatch,
  Sentiment,
} from '../types.ts';

const usd = () => numeric({ precision: 12, scale: 6, mode: 'number' });

export const settings = pgTable('settings', {
  id: text().primaryKey(),
  value: text().notNull(),
  revision: integer().notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull(),
});

export const projects = pgTable(
  'projects',
  {
    id: uuid().primaryKey().defaultRandom(),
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
      .on(t.draft)
      .where(sql`${t.draft}`),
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
  pollIntervalMinutes: integer().notNull(),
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
    briefedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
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
});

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
});
