import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { randomBytes } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  importSettings,
  loadBootstrapConfig,
  runMigrations,
  schema,
  writeSettings,
  type EnvSource,
} from '@openlisten/core';
import { createTestDatabase, testEnv } from '@openlisten/core/testing';
import { describe, expect, it } from 'vitest';

const allow = { authorize: () => Promise.resolve(true) };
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

const startWorker = (env: NodeJS.ProcessEnv, script = 'src/main.ts') => {
  const child = spawn(tsx, ['--import', EGRESS_SETUP, script], {
    cwd: workerDir,
    env: { PATH: process.env.PATH, ...env },
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', resolve);
  });
  return { child, exited, output: () => output };
};

async function importedDatabase(env: EnvSource) {
  const testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  const db = createDb(testDb.url);
  const outcome = await importSettings(
    db,
    { ...env, DATABASE_URL: testDb.url },
    { dryRun: false, now: new Date(), limits: {} },
  );
  if (outcome.status !== 'done') throw new Error(outcome.status);
  return { testDb, db };
}

describe('worker startup', () => {
  it('boots children with the test egress guard loaded first', async () => {
    const { exited, output: read } = startWorker(testEnv(), CHILD_GUARD_PROBE);
    expect(await exited).toBe(0);
    const output = read();
    expect(JSON.parse(output)).toEqual({
      installed: true,
      connect: 'guardedConnect',
    });
  });

  it('exits with a clear error when DATABASE_URL is missing', async () => {
    const { REDIS_URL } = loadBootstrapConfig();
    const { exited, output } = startWorker({ REDIS_URL });
    expect(await exited).not.toBe(0);
    expect(output()).toContain('DATABASE_URL is missing');
  });

  it('exits until the settings import has run', async () => {
    const testDb = await createTestDatabase();
    try {
      const { REDIS_URL } = loadBootstrapConfig();
      const { exited, output } = startWorker({
        DATABASE_URL: testDb.url,
        REDIS_URL,
        REGION_PACKS: 'ng',
      });
      expect(await exited).not.toBe(0);
      expect(output()).toContain('pnpm settings:import');
    } finally {
      await testDb.drop();
    }
  }, 30_000);

  it('exits with a clear error when an active region pack is invalid', async () => {
    const { REDIS_URL } = loadBootstrapConfig();
    const { testDb, db } = await importedDatabase({
      REDIS_URL,
      REGION_PACKS: 'zz',
    });
    try {
      const { exited, output } = startWorker({
        DATABASE_URL: testDb.url,
        REDIS_URL,
      });
      expect(await exited).not.toBe(0);
      expect(output()).toContain('Region pack zz');
    } finally {
      await db.$client.end();
      await testDb.drop();
    }
  }, 30_000);

  it('applies migrations, uses stored settings over env, and exits cleanly on SIGTERM', async () => {
    const { REDIS_URL } = loadBootstrapConfig();
    const { testDb, db } = await importedDatabase({
      REDIS_URL,
      REGION_PACKS: 'ng',
    });
    try {
      const { child, exited, output } = startWorker({
        DATABASE_URL: testDb.url,
        REDIS_URL,
        REGION_PACKS: 'zz',
      });
      await expect.poll(output, { timeout: 15_000 }).toContain('Worker ready');
      expect(output()).toContain(
        'Queues connected: poll-source, classify, alerts, briefs',
      );
      expect(output()).toContain('Migrations applied');
      expect(output()).toContain('"packs":["ng"]');
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      await db.$client.end();
      await testDb.drop();
    }
  }, 30_000);

  it('applies saved settings on the next sync tick and pauses on unreadable ones', async () => {
    const key = randomBytes(32).toString('base64');
    const { REDIS_URL } = loadBootstrapConfig();
    const { testDb, db } = await importedDatabase({
      REDIS_URL,
      ENCRYPTION_KEY: key,
      SCHEDULE_SYNC_SECONDS: '1',
    });
    try {
      const env = {
        DATABASE_URL: testDb.url,
        REDIS_URL,
        ENCRYPTION_KEY: key,
      };
      const { child, exited, output } = startWorker(env);
      await expect.poll(output, { timeout: 15_000 }).toContain('Worker ready');
      expect(output()).toContain('classification is off');
      expect(
        await writeSettings(
          db,
          { ...testEnv(), ...env },
          DEFAULT_WORKSPACE_ID,
          { set: { LLM_MODEL: 'llama3' }, clear: [], revision: 1 },
          new Date(),
          allow,
        ),
      ).toBe('ok');
      await expect
        .poll(output, { timeout: 15_000 })
        .toContain('Settings applied; classification on');
      await db
        .update(schema.workspaceSettings)
        .set({ value: 'v2.broken.value.here', revision: 3 });
      await expect
        .poll(output, { timeout: 15_000 })
        .toContain('Stored settings cannot be read');
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      await db.$client.end();
      await testDb.drop();
    }
  }, 60_000);
});
