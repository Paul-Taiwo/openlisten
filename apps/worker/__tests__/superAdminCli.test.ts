import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  runMigrations,
  schema,
  type Db,
  type EnvSource,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { ROUTES_PER_PROJECT_MAX, addRoute } from '@openlisten/outputs';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NO_INFRA_FILE,
  withGuard,
  PROCESS_TEST_TIMEOUT_MS,
} from '../../../packages/core/__tests__/process/ownedProcess.ts';

vi.setConfig({ testTimeout: PROCESS_TEST_TIMEOUT_MS });

const workerDir = fileURLToPath(new URL('..', import.meta.url));
const tsx = fileURLToPath(new URL('../node_modules/.bin/tsx', import.meta.url));
const EGRESS_SETUP = fileURLToPath(
  new URL(
    '../../../packages/core/__tests__/egress/egressSetup.ts',
    import.meta.url,
  ),
);
const CHILD_GUARD_PROBE = fileURLToPath(
  new URL(
    '../../../packages/core/__tests__/egress/childGuardProbe.ts',
    import.meta.url,
  ),
);
const ROUTE = JSON.stringify({
  kind: 'webhook',
  url: 'https://hooks.example.com/openlisten',
  secret: randomBytes(32).toString('hex'),
});
const cleanups: (() => Promise<void>)[] = [];

function run(script: string, args: string[], env: EnvSource, stdin = '') {
  const child = spawn(
    tsx,
    ['--import', EGRESS_SETUP, script, ...args, '--infra-env', NO_INFRA_FILE],
    {
      cwd: workerDir,
      env: {
        PATH: process.env.PATH,
        NODE_OPTIONS: withGuard(undefined),
        ...env,
      },
    },
  );
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stdin.end(stdin);
  return new Promise<{ code: number | null; output: string }>((resolve) => {
    child.once('exit', (code) => {
      resolve({ code, output });
    });
  });
}

async function database(): Promise<{
  db: Db;
  env: EnvSource;
  projectId: string;
}> {
  const testDb: TestDatabase = await createTestDatabase();
  await runMigrations(testDb.url);
  const db = createDb(testDb.url);
  cleanups.push(async () => {
    await db.$client.end();
    await testDb.drop();
  });
  const [project] = await db
    .insert(schema.projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Payments',
      founderHandles: ['zuri_ceo'],
    })
    .returning({ id: schema.projects.id });
  if (project === undefined) throw new Error('no project');
  return {
    db,
    env: testEnv({
      DATABASE_URL: testDb.url,
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    }),
    projectId: project.id,
  };
}

async function state(db: Db, projectId: string) {
  const [project] = await db
    .select({ founderHandles: schema.projects.founderHandles })
    .from(schema.projects)
    .where(eq(schema.projects.id, projectId));
  const routes = await db.select({ id: schema.routes.id }).from(schema.routes);
  return { founders: project?.founderHandles, routes: routes.length };
}

function attempt(env: EnvSource, projectId: string) {
  return Promise.all([
    run('src/routesAdd.ts', ['--project', projectId], env, ROUTE),
    run(
      'src/projectFounders.ts',
      ['--project', projectId, '--handles', 'new_ceo'],
      env,
    ),
  ]);
}

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

describe('super admin CLIs', () => {
  it('run children with the test egress guard loaded first', async () => {
    const { code, output } = await run(CHILD_GUARD_PROBE, [], testEnv());
    expect(code).toBe(0);
    expect(JSON.parse(output)).toEqual({
      installed: true,
      connect: 'guardedConnect',
    });
  });

  it('write nothing while admin settings are invalid, and write once they are healthy', async () => {
    const { db, env, projectId } = await database();
    await initializeSettings(db, env);
    const [healthy] = await db.select().from(schema.adminSettings);
    if (healthy === undefined) throw new Error('no settings row');
    await db.update(schema.adminSettings).set({
      value: JSON.stringify({ values: { OUTPUT_REQUEST_TIMEOUT_MS: 'soon' } }),
    });
    for (const { code, output } of await attempt(env, projectId)) {
      expect(code).not.toBe(0);
      expect(output).toContain('Admin settings are invalid');
    }
    expect(await state(db, projectId)).toEqual({
      founders: ['zuri_ceo'],
      routes: 0,
    });
    await db.update(schema.adminSettings).set({ value: healthy.value });
    for (const { code } of await attempt(env, projectId)) expect(code).toBe(0);
    expect(await state(db, projectId)).toEqual({
      founders: ['new_ceo'],
      routes: 1,
    });
  }, 60_000);

  it('refuses a route past the per-project limit', async () => {
    const { db, env, projectId } = await database();
    await initializeSettings(db, env);
    const key = env.ENCRYPTION_KEY;
    if (key === undefined) throw new Error('no key');
    for (let index = 0; index < ROUTES_PER_PROJECT_MAX; index += 1)
      await db.transaction((tx) =>
        addRoute(tx, key, {
          projectId,
          match: {},
          output: JSON.parse(ROUTE),
        }),
      );
    const { code } = await run(
      'src/routesAdd.ts',
      ['--project', projectId],
      env,
      ROUTE,
    );
    expect(code).not.toBe(0);
    expect((await state(db, projectId)).routes).toBe(ROUTES_PER_PROJECT_MAX);
  }, 60_000);
});
