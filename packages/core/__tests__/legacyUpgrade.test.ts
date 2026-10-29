import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { encryptSecret } from '../src/crypto/encryptSecret.ts';
import { DEFAULT_WORKSPACE_ID, MIGRATIONS_FOLDER } from '../src/constants.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type { TestDatabase } from '../src/types.ts';

const BEFORE_TENANCY = 18;
const KEY = randomBytes(32).toString('base64');
const AT = '2026-09-01T08:00:00Z';
const LEGACY_TABLES = {
  projects:
    'id, name, website, description, x_handle, packs, keywords, negative_keywords, founder_handles, draft, x_cap_usd, llm_budget_usd, brief_time, brief_timezone, brief_quiet_day, suggested_at',
  sources:
    'id, project_id, type, config, cursor, poll_interval_minutes, surge_until, enabled, poll_generation',
  runs: 'id, source_id, started_at, finished_at, fetched, inserted, cost_usd, error',
  mentions:
    'id, project_id, source_id, source_type, external_id, url, author, text, created_at, content_hash, relevance, label, parent_label, sentiment, summary, handled, classified_at, duplicate_of, classify_batch_id, classify_queued_at, alerts_batch_id, alerts_queued_at, label_confidence, matched_keywords, briefed_at',
  label_corrections:
    'id, mention_id, from_label, from_parent_label, to_label, to_parent_label, corrected_at',
  routes: 'id, project_id, match, output_type, output_config, briefs, name',
  deliveries:
    'id, route_id, mention_id, status, attempts, last_error, external_url, updated_at',
  spikes: 'id, project_id, detected_at, cooldown_until, alert',
  spike_deliveries:
    'id, spike_id, route_id, status, attempts, last_error, updated_at',
  budgets: 'id, project_id, provider, month, cap_usd, spent_usd, per_query',
  briefs:
    'id, project_id, date, body, sent_to, data, rejected_to, destinations',
  keyword_suggestions:
    'id, project_id, term, "group", est_monthly_cost, status, position, evidence, suggested_at',
  settings: 'id, value, revision, updated_at',
} as const;

let testDb: TestDatabase;
let folder: string | null = null;
let dispose = () => Promise.resolve();

beforeAll(async () => {
  testDb = await createTestDatabase();
  dispose = testDb.drop;
  const migrations = await mkdtemp(join(tmpdir(), 'openlisten-legacy-'));
  folder = migrations;
  await cp(MIGRATIONS_FOLDER, migrations, { recursive: true });
  const journal = join(migrations, 'meta', '_journal.json');
  const parsed = JSON.parse(await readFile(journal, 'utf8')) as {
    entries: unknown[];
  };
  await writeFile(
    journal,
    JSON.stringify({
      ...parsed,
      entries: parsed.entries.slice(0, BEFORE_TENANCY),
    }),
  );
  await withClient((client) =>
    migrate(drizzle({ client }), { migrationsFolder: migrations }),
  );
});

afterAll(async () => {
  try {
    if (folder !== null) await rm(folder, { recursive: true, force: true });
  } finally {
    await dispose();
  }
});

async function withClient<T>(work: (client: postgres.Sql) => Promise<T>) {
  const client = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function populate(client: postgres.Sql) {
  const [live] = await client<{ id: string }[]>`
    insert into projects (name, website, description, x_handle, packs, keywords,
      negative_keywords, founder_handles, x_cap_usd, llm_budget_usd, brief_time,
      brief_timezone, suggested_at)
    values ('Zuripay', 'https://zuripay.example', 'Payments', 'zuripay',
      '["ng"]', '["zuripay"]', '["zuri cake"]', '["ade"]', 12.5, 3.25, '08:30',
      'Africa/Lagos', ${AT})
    returning id`;
  const [draft] = await client<{ id: string }[]>`
    insert into projects (name, description, draft) values ('Tallybook', 'Books', true)
    returning id`;
  if (live === undefined || draft === undefined) throw new Error('No project');
  const [hn, rss] = await client<{ id: string }[]>`
    insert into sources (project_id, type, config, cursor, poll_interval_minutes)
    values (${live.id}, 'hn', '{}', 'hn-cursor', 30),
           (${live.id}, 'rss', '{"urls":["https://zuripay.example/feed.xml"]}', 'rss-cursor', 60)
    returning id`;
  if (hn === undefined || rss === undefined) throw new Error('No source');
  await client`
    insert into runs (source_id, started_at, finished_at, fetched, inserted, cost_usd)
    values (${hn.id}, ${AT}, ${AT}, 12, 3, 0)`;
  const [first] = await client<{ id: string }[]>`
    insert into mentions (project_id, source_id, source_type, external_id, url, author,
      text, created_at, content_hash, relevance, label, parent_label, sentiment, summary,
      handled, classified_at)
    values (${live.id}, ${hn.id}, 'hn', 'hn-1', 'https://news.example/1', 'ada',
      'Zuripay charged me twice', ${AT}, 'hash-1', 92, 'double_debit', 'complaint',
      'negative', 'Double charge', true, ${AT})
    returning id`;
  await client`
    update mentions set label_confidence = 0.87, matched_keywords = '["zuripay"]',
      briefed_at = ${AT}
    where external_id = 'hn-1'`;
  if (first === undefined) throw new Error('No mention');
  const [copy] = await client<{ id: string }[]>`
    insert into mentions (project_id, source_id, source_type, external_id, url, text,
      created_at, content_hash, duplicate_of)
    values (${live.id}, ${rss.id}, 'rss', 'rss-1', 'https://blog.example/1',
      'Zuripay charged me twice', ${AT}, 'hash-1', ${first.id})
    returning id`;
  await client`
    update mentions set classify_batch_id = gen_random_uuid(), classify_queued_at = ${AT},
      alerts_batch_id = gen_random_uuid(), alerts_queued_at = ${AT}
    where external_id = 'rss-1'`;
  if (copy === undefined) throw new Error('No copy');
  await client`
    insert into label_corrections (mention_id, from_label, from_parent_label, to_label,
      to_parent_label, corrected_at)
    values (${first.id}, 'complaint', 'complaint', 'double_debit', 'complaint', ${AT})`;
  const [route] = await client<{ id: string }[]>`
    insert into routes (project_id, match, output_type, output_config, name)
    values (${live.id}, '{"minRelevance":70}', 'webhook',
      ${encryptSecret(JSON.stringify({ kind: 'webhook', url: 'https://hooks.example/1' }), KEY)},
      'Support hook')
    returning id`;
  if (route === undefined) throw new Error('No route');
  await client`
    insert into deliveries (route_id, mention_id, status, attempts, external_url, updated_at)
    values (${route.id}, ${first.id}, 'sent', 1, 'https://hooks.example/r/1', ${AT})`;
  const [spike] = await client<{ id: string }[]>`
    insert into spikes (project_id, detected_at, cooldown_until, alert)
    values (${live.id}, ${AT}, ${AT}, '{"count":31}')
    returning id`;
  if (spike === undefined) throw new Error('No spike');
  await client`
    insert into spike_deliveries (spike_id, route_id, status, attempts, last_error, updated_at)
    values (${spike.id}, ${route.id}, 'failed', 3, 'timeout', ${AT})`;
  await client`
    insert into budgets (project_id, provider, month, cap_usd, spent_usd, per_query)
    values (${live.id}, 'x', '2026-09', 12.5, 4.123456, '{"q":4.123456}'),
           (${live.id}, 'llm', '2026-09', 3.25, 0.5, '{}')`;
  await client`
    insert into briefs (project_id, date, body, sent_to, data)
    values (${live.id}, '2026-09-01', 'Two double debits', '["slack"]', '{"quiet":false}')`;
  await client`
    insert into keyword_suggestions (project_id, term, "group", est_monthly_cost, status,
      position, evidence, suggested_at)
    values (${live.id}, 'zuri pay', 'misspellings', 0.4, 'pending', 1, '["hn-1"]', ${AT})`;
  await client`
    insert into settings (id, value, revision, updated_at)
    values ('instance', 'v2.legacy.sealed.value', 7, ${AT})`;
}

async function snapshot(client: postgres.Sql) {
  const tables: Record<string, unknown[]> = {};
  for (const [table, columns] of Object.entries(LEGACY_TABLES))
    tables[table] = await client.unsafe(
      `select ${columns} from ${table} order by id`,
    );
  return tables;
}

describe('offline upgrade of a populated pre-tenancy install', () => {
  it('keeps every legacy row and column, moves projects into the default workspace, and is idempotent', async () => {
    const historical = await withClient(
      (client) => client<{ table_name: string; columns: string }[]>`
        select table_name, string_agg(column_name, ',' order by column_name) as columns
        from information_schema.columns
        where table_schema = 'public'
        group by table_name`,
    );
    expect(
      Object.fromEntries(
        historical.map(({ table_name: table, columns }) => [table, columns]),
      ),
    ).toEqual(
      Object.fromEntries(
        Object.entries(LEGACY_TABLES).map(([table, columns]) => [
          table,
          columns
            .split(',')
            .map((column) => column.trim().replaceAll('"', ''))
            .sort()
            .join(','),
        ]),
      ),
    );
    const before = await withClient(async (client) => {
      await populate(client);
      return snapshot(client);
    });
    for (const rows of Object.values(before))
      expect(rows.length).toBeGreaterThan(0);

    await runMigrations(testDb.url);
    const after = await withClient(snapshot);
    expect(after).toEqual(before);
    const placed = await withClient(
      (client) =>
        client<
          { workspace_id: string }[]
        >`select distinct workspace_id from projects`,
    );
    expect(placed).toEqual([{ workspace_id: DEFAULT_WORKSPACE_ID }]);

    const applied = await withClient(
      (client) =>
        client<
          { count: string }[]
        >`select count(*)::text as count from drizzle.__drizzle_migrations`,
    );
    await runMigrations(testDb.url);
    expect(await withClient(snapshot)).toEqual(before);
    expect(
      await withClient(
        (client) =>
          client<
            { count: string }[]
          >`select count(*)::text as count from drizzle.__drizzle_migrations`,
      ),
    ).toEqual(applied);
  });
});
