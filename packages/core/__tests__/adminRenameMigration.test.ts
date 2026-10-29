import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_WORKSPACE_ID, MIGRATIONS_FOLDER } from '../src/constants.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type { TestDatabase } from '../src/types.ts';

const BEFORE_RENAME = 42;
const AT = new Date('2026-10-01T08:00:00Z');
const DIGEST = 'a'.repeat(64);

interface Journal {
  entries: unknown[];
}

let testDb: TestDatabase;
let folder: string;

async function withClient<T>(run: (client: postgres.Sql) => Promise<T>) {
  const client = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function migrateFirst(count: number) {
  await cp(MIGRATIONS_FOLDER, folder, { recursive: true });
  const path = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(path, 'utf8')) as Journal;
  await writeFile(
    path,
    JSON.stringify({ ...journal, entries: journal.entries.slice(0, count) }),
  );
  await withClient((client) =>
    migrate(drizzle({ client }), { migrationsFolder: folder }),
  );
}

async function seedBeforeRename(secrets: string | null = null) {
  return withClient(async (client) => {
    const superAdmin = randomUUID();
    const member = randomUUID();
    await client`
      insert into users (id, email, password_hash, operator, password_changed_at, created_at)
      values (${superAdmin}, 'super@invented.example', 'hash-a', true, ${AT}, ${AT}),
             (${member}, 'member@invented.example', 'hash-b', false, ${AT}, ${AT})`;
    await client`
      insert into instance_state
        (id, bootstrap_completed_at, network_policy_revision, setup_secret_version, setup_secret_digest)
      values ('instance', ${AT}, 3, 2, ${DIGEST})
      on conflict (id) do update set
        bootstrap_completed_at = excluded.bootstrap_completed_at,
        network_policy_revision = excluded.network_policy_revision,
        setup_secret_version = excluded.setup_secret_version,
        setup_secret_digest = excluded.setup_secret_digest`;
    await client`
      insert into instance_settings (id, value, secrets, revision, updated_at)
      values ('instance', '{"values":{"X_MAX_RESULTS":"50"},"limits":{}}', ${secrets}, 5, ${AT})`;
    const [exception] = await client<{ id: string }[]>`
      insert into network_exceptions
        (scope, scheme, host, port, address, label, created_by, created_at)
      values ('instance', 'http', 'ollama.invented', 11434, '10.0.0.5', 'Ollama', ${superAdmin}, ${AT})
      returning id`;
    const [scoped] = await client<{ id: string }[]>`
      insert into network_exceptions
        (scope, workspace_id, scheme, host, port, address, label, created_by, created_at)
      values ('workspace', ${DEFAULT_WORKSPACE_ID}, 'http', 'ollama.invented', 11434, '10.0.0.5', 'Ollama', ${member}, ${AT})
      returning id`;
    return { superAdmin, member, exception: exception?.id, scoped: scoped?.id };
  });
}

const tableNames = (client: postgres.Sql) =>
  client<{ table_name: string }[]>`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_name in
      ('instance_state', 'instance_settings', 'admin_state', 'admin_settings')
    order by table_name`.then((rows) => rows.map((row) => row.table_name));

const appliedCount = (client: postgres.Sql) =>
  client<{ count: number }[]>`
    select count(*)::int as count from drizzle.__drizzle_migrations`.then(
    ([row]) => row?.count,
  );

beforeEach(async () => {
  testDb = await createTestDatabase();
  folder = await mkdtemp(join(tmpdir(), 'openlisten-migrations-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
  await testDb.drop();
});

describe('renaming instance and operator to admin and super admin', () => {
  it('migrates a fresh database and refuses the old scope afterwards', async () => {
    await runMigrations(testDb.url);

    await withClient(async (client) => {
      expect(await tableNames(client)).toEqual([
        'admin_settings',
        'admin_state',
      ]);
      await expect(
        client`
          insert into network_exceptions (scope, scheme, host, port, address, label)
          values ('instance', 'http', 'a.invented', 8080, '10.0.0.6', 'A')`,
      ).rejects.toThrow();
    });
  });

  it('keeps every id, field and flag across the rename', async () => {
    await migrateFirst(BEFORE_RENAME);
    const seeded = await seedBeforeRename();

    await runMigrations(testDb.url);

    await withClient(async (client) => {
      expect(await tableNames(client)).toEqual([
        'admin_settings',
        'admin_state',
      ]);
      expect(
        await client`select id, bootstrap_completed_at, network_policy_revision, setup_secret_version, setup_secret_digest from admin_state`,
      ).toEqual([
        {
          id: 'admin',
          bootstrap_completed_at: AT,
          network_policy_revision: 3,
          setup_secret_version: 2,
          setup_secret_digest: DIGEST,
        },
      ]);
      expect(await client`select * from admin_settings`).toEqual([
        {
          id: 'admin',
          value: '{"values":{"X_MAX_RESULTS":"50"},"limits":{}}',
          secrets: null,
          revision: 5,
          updated_at: AT,
        },
      ]);
      expect(
        await client`select id, super_admin from users order by email`,
      ).toEqual([
        { id: seeded.member, super_admin: false },
        { id: seeded.superAdmin, super_admin: true },
      ]);
      expect(
        await client`
          select id, scope, workspace_id, created_by from network_exceptions
          order by scope`,
      ).toEqual([
        {
          id: seeded.exception,
          scope: 'admin',
          workspace_id: null,
          created_by: seeded.superAdmin,
        },
        {
          id: seeded.scoped,
          scope: 'workspace',
          workspace_id: DEFAULT_WORKSPACE_ID,
          created_by: seeded.member,
        },
      ]);
    });
  });

  it('refuses a saved email password and rolls back every step', async () => {
    await migrateFirst(BEFORE_RENAME);
    await seedBeforeRename('sealed-invented-ciphertext');

    const failure = await runMigrations(testDb.url).catch(
      (error: unknown) => error,
    );
    expect(
      JSON.stringify(failure, Object.getOwnPropertyNames(failure)),
    ).toContain('Saved admin email password must be cleared');

    await withClient(async (client) => {
      expect(await tableNames(client)).toEqual([
        'instance_settings',
        'instance_state',
      ]);
      expect(await appliedCount(client)).toBe(BEFORE_RENAME);
      expect(await client`select id, secrets from instance_settings`).toEqual([
        { id: 'instance', secrets: 'sealed-invented-ciphertext' },
      ]);
      expect(
        await client`select count(*)::int as count from users where operator`,
      ).toEqual([{ count: 1 }]);
      expect(
        await client`select scope from network_exceptions order by scope`,
      ).toEqual([{ scope: 'instance' }, { scope: 'workspace' }]);
    });
  });

  it('refuses conflicting old and new singleton rows without merging', async () => {
    await migrateFirst(BEFORE_RENAME);
    await seedBeforeRename();
    await withClient(
      (client) =>
        client`
          insert into instance_settings (id, value, revision, updated_at)
          values ('admin', '{}', 1, ${AT})`,
    );

    const failure = await runMigrations(testDb.url).catch(
      (error: unknown) => error,
    );
    expect(
      JSON.stringify(failure, Object.getOwnPropertyNames(failure)),
    ).toContain('Conflicting admin settings rows require review');

    await withClient(async (client) => {
      expect(await appliedCount(client)).toBe(BEFORE_RENAME);
      expect(
        await client`select id from instance_settings order by id`,
      ).toEqual([{ id: 'admin' }, { id: 'instance' }]);
    });
  });

  it('migrates a database with no settings row yet', async () => {
    await migrateFirst(BEFORE_RENAME);

    await runMigrations(testDb.url);

    await withClient(async (client) => {
      expect(await client`select id from admin_settings`).toEqual([]);
    });
  });
});
