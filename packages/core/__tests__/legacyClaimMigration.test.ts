import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../src/constants.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type { TestDatabase } from '../src/types.ts';

const BEFORE_RELABEL = 40;
const CREATED = new Date('2026-09-01T08:00:00Z');
const EXPIRES = new Date('2026-09-01T09:00:00Z');
const CONSUMED = new Date('2026-09-01T08:30:00Z');

interface Journal {
  entries: unknown[];
}

interface TokenRow {
  id: string;
  purpose: string;
  token_digest: string;
  user_id: string | null;
  created_at: Date;
  expires_at: Date;
  consumed_at: Date | null;
  revoked_at: Date | null;
}

let testDb: TestDatabase;
let folder: string;

async function migrateFirst(count: number) {
  await rm(folder, { recursive: true, force: true });
  await cp(MIGRATIONS_FOLDER, folder, { recursive: true });
  const path = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(path, 'utf8')) as Journal;
  await writeFile(
    path,
    JSON.stringify({ ...journal, entries: journal.entries.slice(0, count) }),
  );
  const client = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  try {
    await migrate(drizzle({ client }), { migrationsFolder: folder });
  } finally {
    await client.end();
  }
}

async function withClient<T>(run: (client: postgres.Sql) => Promise<T>) {
  const client = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

const insertClaim = (
  client: postgres.Sql,
  purpose: string,
  consumedAt: Date | null,
  revokedAt: Date | null = null,
) =>
  client<TokenRow[]>`
    insert into account_tokens
      (id, purpose, token_digest, created_at, expires_at, consumed_at, revoked_at)
    values (${randomUUID()}, ${purpose}, ${randomUUID()}, ${CREATED}, ${EXPIRES}, ${consumedAt}, ${revokedAt})
    returning id, purpose, token_digest, user_id, created_at, expires_at,
      consumed_at, revoked_at`;

const tokens = (client: postgres.Sql) =>
  client<TokenRow[]>`
    select id, purpose, token_digest, user_id, created_at, expires_at,
      consumed_at, revoked_at
    from account_tokens order by created_at, id`;

const hasImportColumn = (client: postgres.Sql) =>
  client<{ exists: boolean }[]>`
    select exists (
      select 1 from information_schema.columns
      where table_name in ('instance_settings', 'admin_settings')
        and column_name = 'env_imported_at'
    ) as exists`.then(([row]) => row?.exists);

beforeEach(async () => {
  testDb = await createTestDatabase();
  folder = await mkdtemp(join(tmpdir(), 'openlisten-migrations-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
  await testDb.drop();
});

describe('removing the legacy setup claim', () => {
  it('migrates a fresh database and refuses the old purpose afterwards', async () => {
    await runMigrations(testDb.url);

    await withClient(async (client) => {
      expect(await hasImportColumn(client)).toBe(false);
      await expect(insertClaim(client, 'legacy-claim', null)).rejects.toThrow();
    });
  });

  it('relabels consumed legacy claims and keeps every other field', async () => {
    await migrateFirst(BEFORE_RELABEL);
    const legacy = await withClient(async (client) => {
      await insertClaim(client, 'legacy-claim', CONSUMED);
      await insertClaim(client, 'legacy-claim', CONSUMED, CONSUMED);
      return tokens(client);
    });

    await runMigrations(testDb.url);

    await withClient(async (client) => {
      expect(await tokens(client)).toEqual(
        legacy.map((row) => ({ ...row, purpose: 'bootstrap' })),
      );
    });
  });

  it('refuses an unconsumed legacy claim and changes nothing', async () => {
    await migrateFirst(BEFORE_RELABEL);
    const before = await withClient(async (client) => {
      await insertClaim(client, 'legacy-claim', CONSUMED);
      await insertClaim(client, 'legacy-claim', null, CONSUMED);
      return tokens(client);
    });

    const failure = await runMigrations(testDb.url).catch(
      (error: unknown) => error,
    );
    expect(
      JSON.stringify(failure, Object.getOwnPropertyNames(failure)),
    ).toContain('Unconsumed legacy setup claims require review');

    await withClient(async (client) => {
      expect(await tokens(client)).toEqual(before);
      expect(await hasImportColumn(client)).toBe(true);
    });
  });

  it('migrates a database with no legacy claims', async () => {
    await migrateFirst(BEFORE_RELABEL);
    const [bootstrap] = await withClient((client) =>
      insertClaim(client, 'bootstrap', CONSUMED),
    );

    await runMigrations(testDb.url);

    await withClient(async (client) => {
      expect(await tokens(client)).toEqual([bootstrap]);
    });
  });

  it('still allows only one unsettled setup claim', async () => {
    await runMigrations(testDb.url);

    await withClient(async (client) => {
      await insertClaim(client, 'bootstrap', null);
      await expect(insertClaim(client, 'bootstrap', null)).rejects.toThrow();
    });
  });
});
