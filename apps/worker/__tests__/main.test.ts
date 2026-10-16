import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  QUEUE_NAMES,
  createDb,
  createRedis,
  importSettings,
  loadBootstrapConfig,
  runMigrations,
  schema,
  writeSettings,
  type EnvSource,
} from '@openlisten/core';
import { createTestDatabase, testEnv } from '@openlisten/core/testing';
import { Queue } from 'bullmq';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  CLASSIFICATION_OFF_LOG,
  OPERATOR_SETTINGS_INVALID,
  SYNC_SCHEDULER_ID,
} from '../src/constants.ts';

const allow = { authorize: () => Promise.resolve(true) };
const logRecordSchema = z.object({
  msg: z.string(),
  workspaceId: z.string().optional(),
});

function records(output: string) {
  return output.split('\n').flatMap((line) => {
    try {
      const parsed = logRecordSchema.safeParse(JSON.parse(line));
      return parsed.success ? [{ ...parsed.data, line }] : [];
    } catch {
      return [];
    }
  });
}

function instanceEvents(output: string, message: string) {
  return records(output).filter(
    (record) => record.msg === message && record.workspaceId === undefined,
  );
}

function eventLines(output: string, message: string) {
  return records(output)
    .filter((record) => record.msg === message)
    .map((record) => record.line)
    .join('\n');
}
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

const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const STOP_GRACE_MS = 5000;
const running: (() => Promise<void>)[] = [];

async function stopWorkers() {
  await Promise.all(running.splice(0).map((stop) => stop()));
}

afterEach(stopWorkers);

afterAll(async () => {
  await redis.quit();
});

const startWorker = (env: NodeJS.ProcessEnv, script = 'src/main.ts') => {
  const prefix = `test-worker-${randomUUID()}`;
  const child = spawn(tsx, ['--import', EGRESS_SETUP, script], {
    cwd: workerDir,
    env: { PATH: process.env.PATH, QUEUE_PREFIX: prefix, ...env },
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', resolve);
  });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      const force = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS);
      await exited;
      clearTimeout(force);
    }
    await Promise.all(
      QUEUE_NAMES.map(async (name) => {
        const queue = new Queue(name, { connection: redis, prefix });
        await queue.obliterate({ force: true });
        await queue.close();
      }),
    );
    const leftover = await redis.keys(`${prefix}:*`);
    if (leftover.length > 0) await redis.del(...leftover);
  };
  running.push(stop);
  return { child, exited, output: () => output, prefix, stop };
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

describe('instance log events', () => {
  it('counts only the instance-level record of a message, not workspace records or other output', () => {
    const output = [
      'not json at all',
      JSON.stringify({ msg: OPERATOR_SETTINGS_INVALID, level: 50 }),
      JSON.stringify({
        msg: OPERATOR_SETTINGS_INVALID,
        workspaceId: DEFAULT_WORKSPACE_ID,
        reason: 'operator-invalid',
      }),
      JSON.stringify({
        msg: OPERATOR_SETTINGS_INVALID,
        workspaceId: randomUUID(),
        reason: 'operator-invalid',
      }),
      JSON.stringify({ msg: 'Worker ready' }),
      `prefix ${OPERATOR_SETTINGS_INVALID}`,
    ].join('\n');
    expect(instanceEvents(output, OPERATOR_SETTINGS_INVALID)).toHaveLength(1);
    expect(
      eventLines(output, OPERATOR_SETTINGS_INVALID).split('\n'),
    ).toHaveLength(3);
  });
});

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
      await stopWorkers();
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
      await stopWorkers();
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
        'Queues connected: poll-source, classify, alerts, spikes, briefs',
      );
      expect(output()).toContain('Migrations applied');
      expect(output()).toContain('"packs":["ng"]');
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      await stopWorkers();
      await db.$client.end();
      await testDb.drop();
    }
  }, 30_000);

  it('starts with several workspaces and pauses only the one that cannot be read', async () => {
    const { REDIS_URL } = loadBootstrapConfig();
    const key = randomBytes(32).toString('base64');
    const { testDb, db } = await importedDatabase({
      REDIS_URL,
      ENCRYPTION_KEY: key,
    });
    try {
      const [broken] = await db
        .insert(schema.workspaces)
        .values({ name: 'Broken' })
        .returning({ id: schema.workspaces.id });
      if (broken === undefined) throw new Error('no workspace');
      await db.insert(schema.workspaceSettings).values({
        workspaceId: broken.id,
        value: 'v2.broken.value.here',
        revision: 1,
        updatedAt: new Date(),
      });
      const { child, exited, output } = startWorker({
        DATABASE_URL: testDb.url,
        REDIS_URL,
        ENCRYPTION_KEY: key,
      });
      await expect.poll(output, { timeout: 15_000 }).toContain('Worker ready');
      expect(output()).toContain('Stored settings cannot be read');
      expect(output()).toContain(broken.id);
      expect(output()).toContain('Settings applied');
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      await stopWorkers();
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
      await stopWorkers();
      await db.$client.end();
      await testDb.drop();
    }
  }, 60_000);

  it('keeps running while instance settings are invalid after boot, and resumes once they are fixed', async () => {
    const key = randomBytes(32).toString('base64');
    const { REDIS_URL } = loadBootstrapConfig();
    const { testDb, db } = await importedDatabase({
      REDIS_URL,
      ENCRYPTION_KEY: key,
      SCHEDULE_SYNC_SECONDS: '1',
    });
    const applied = (text: string) =>
      text.split(CLASSIFICATION_OFF_LOG).length - 1;
    try {
      const [saved] = await db.select().from(schema.instanceSettings);
      if (saved === undefined) throw new Error('no instance settings');
      const { child, exited, output } = startWorker({
        DATABASE_URL: testDb.url,
        REDIS_URL,
        ENCRYPTION_KEY: key,
      });
      await expect.poll(output, { timeout: 15_000 }).toContain('Worker ready');
      expect(applied(output())).toBe(1);
      await db
        .update(schema.instanceSettings)
        .set({ value: '{"broken"', revision: saved.revision + 1 });
      await expect
        .poll(() => instanceEvents(output(), OPERATOR_SETTINGS_INVALID), {
          timeout: 15_000,
        })
        .toHaveLength(1);
      expect(child.exitCode).toBeNull();
      await db
        .update(schema.instanceSettings)
        .set({ value: saved.value, revision: saved.revision + 2 });
      await expect.poll(() => applied(output()), { timeout: 15_000 }).toBe(2);
      expect(
        instanceEvents(output(), OPERATOR_SETTINGS_INVALID),
        eventLines(output(), OPERATOR_SETTINGS_INVALID),
      ).toHaveLength(1);
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      await stopWorkers();
      await db.$client.end();
      await testDb.drop();
    }
  }, 60_000);

  it('runs concurrent workers in their own queue namespaces and leaves nothing behind when stopped', async () => {
    const { REDIS_URL } = loadBootstrapConfig();
    const databases = await Promise.all(
      [0, 1].map(() => importedDatabase({ REDIS_URL })),
    );
    const schedulers = async (prefix: string) => {
      const queue = new Queue('poll-source', { connection: redis, prefix });
      const ids = (await queue.getJobSchedulers()).map(({ key }) => key);
      await queue.close();
      return ids;
    };
    try {
      const workers = databases.map(({ testDb }) =>
        startWorker({ DATABASE_URL: testDb.url, REDIS_URL }),
      );
      for (const { output } of workers)
        await expect
          .poll(output, { timeout: 15_000 })
          .toContain('Sources scheduled');
      const [first, second] = workers;
      if (first === undefined || second === undefined)
        throw new Error('no workers');
      expect(first.prefix).not.toBe(second.prefix);
      expect(await schedulers(first.prefix)).toContain(SYNC_SCHEDULER_ID);
      expect(await schedulers(second.prefix)).toContain(SYNC_SCHEDULER_ID);
      await stopWorkers();
      for (const { child, prefix } of workers) {
        expect(child.exitCode ?? child.signalCode).not.toBeNull();
        expect(await redis.keys(`${prefix}:*`)).toEqual([]);
      }
    } finally {
      await stopWorkers();
      for (const { testDb, db } of databases) {
        await db.$client.end();
        await testDb.drop();
      }
    }
  }, 60_000);
});
