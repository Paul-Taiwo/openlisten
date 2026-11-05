import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  QUEUE_NAMES,
  createDb,
  createRedis,
  loadBootstrapConfig,
  runMigrations,
  schema,
  writeSettings,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { Queue } from 'bullmq';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  CLASSIFICATION_OFF_LOG,
  ADMIN_SETTINGS_INVALID,
  SYNC_SCHEDULER_ID,
} from '../src/constants.ts';
import {
  CHILD_TIMEOUT_MS,
  NO_INFRA_FILE,
  withGuard,
  PROCESS_TEST_TIMEOUT_MS,
} from '../../../packages/core/__tests__/process/ownedProcess.ts';

vi.setConfig({ testTimeout: PROCESS_TEST_TIMEOUT_MS });

type WorkerState = Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode'>;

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

function adminEvents(output: string, message: string) {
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
const SYNC_WAIT_MS = 15_000;
const READY_POLL_MS = 100;
const FAKE_DEADLINE_MS = 300;
const STARTUP_CASE_MS = CHILD_TIMEOUT_MS + STOP_GRACE_MS;
const SYNCED_CASE_MS = STARTUP_CASE_MS + 2 * SYNC_WAIT_MS;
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
  const child = spawn(
    tsx,
    ['--import', EGRESS_SETUP, script, '--infra-env', NO_INFRA_FILE],
    {
      cwd: workerDir,
      env: {
        PATH: process.env.PATH,
        QUEUE_PREFIX: prefix,
        NODE_OPTIONS: withGuard(undefined),
        ...env,
      },
    },
  );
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

async function untilLogged(
  workers: { child: WorkerState; output: () => string }[],
  marker: string,
  deadline = Date.now() + CHILD_TIMEOUT_MS,
) {
  const started = Date.now();
  for (;;) {
    for (const { child } of workers)
      if (child.exitCode !== null || child.signalCode !== null)
        throw new Error(
          `Worker ${String(child.pid)} exited (code ${String(child.exitCode)}, signal ${String(child.signalCode)}) before every worker logged "${marker}"`,
        );
    const waiting = workers.filter(({ output }) => !output().includes(marker));
    if (waiting.length === 0) return;
    if (Date.now() > deadline)
      throw new Error(
        `Workers ${waiting.map(({ child }) => String(child.pid)).join(', ')} were still running without logging "${marker}" after ${String(Date.now() - started)} ms`,
      );
    await delay(READY_POLL_MS);
  }
}

async function freshDatabase(values: Record<string, string> = {}) {
  const testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  const db = createDb(testDb.url);
  await initializeSettings(db, testEnv(), values);
  return { testDb, db };
}

describe('admin log events', () => {
  it('counts only the admin-level record of a message, not workspace records or other output', () => {
    const output = [
      'not json at all',
      JSON.stringify({ msg: ADMIN_SETTINGS_INVALID, level: 50 }),
      JSON.stringify({
        msg: ADMIN_SETTINGS_INVALID,
        workspaceId: DEFAULT_WORKSPACE_ID,
        reason: 'admin-invalid',
      }),
      JSON.stringify({
        msg: ADMIN_SETTINGS_INVALID,
        workspaceId: randomUUID(),
        reason: 'admin-invalid',
      }),
      JSON.stringify({ msg: 'Worker ready' }),
      `prefix ${ADMIN_SETTINGS_INVALID}`,
    ].join('\n');
    expect(adminEvents(output, ADMIN_SETTINGS_INVALID)).toHaveLength(1);
    expect(eventLines(output, ADMIN_SETTINGS_INVALID).split('\n')).toHaveLength(
      3,
    );
  });
});

describe('waiting for workers to log a marker', () => {
  const worker = (
    pid: number,
    text: string,
    exitCode: number | null = null,
  ) => {
    const reads = { count: 0 };
    return {
      reads,
      child: { pid, exitCode, signalCode: null },
      output: () => {
        reads.count += 1;
        return text;
      },
    };
  };

  it('fails at once when a worker exits before logging the marker', async () => {
    await expect(
      untilLogged([worker(11, 'booting', 1)], 'Worker ready'),
    ).rejects.toThrow('Worker 11 exited (code 1, signal null)');
  });

  it('fails at the deadline while a worker is still running', async () => {
    await expect(
      untilLogged(
        [worker(12, 'booting')],
        'Worker ready',
        Date.now() + FAKE_DEADLINE_MS,
      ),
    ).rejects.toThrow('Workers 12 were still running');
  });

  it('fails when a ready worker exits before the other is ready, and stops polling', async () => {
    const ready = worker(13, 'Sources scheduled');
    const starting = worker(14, 'booting');
    setTimeout(() => {
      ready.child.exitCode = 0;
    }, 2 * READY_POLL_MS);
    await expect(
      untilLogged(
        [ready, starting],
        'Sources scheduled',
        Date.now() + FAKE_DEADLINE_MS * 3,
      ),
    ).rejects.toThrow('Worker 13 exited (code 0, signal null)');
    const reads = starting.reads.count;
    expect(reads).toBeGreaterThan(0);
    await delay(3 * READY_POLL_MS);
    expect(starting.reads.count).toBe(reads);
  });
});

describe('worker startup', { timeout: STARTUP_CASE_MS }, () => {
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
    expect(output()).not.toContain('Migrations applied');
  });

  it('starts a fresh install on default settings', async () => {
    const testDb = await createTestDatabase();
    try {
      const { REDIS_URL } = loadBootstrapConfig();
      const { child, exited, output } = startWorker({
        DATABASE_URL: testDb.url,
        REDIS_URL,
      });
      await untilLogged([{ child, output }], 'Worker ready');
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      await stopWorkers();
      await testDb.drop();
    }
  });

  it('exits with a clear error when an active region pack is invalid', async () => {
    const { REDIS_URL } = loadBootstrapConfig();
    const { testDb, db } = await freshDatabase({ REGION_PACKS: 'zz' });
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
  });

  it('applies migrations, uses stored settings over env, and exits cleanly on SIGTERM', async () => {
    const { REDIS_URL } = loadBootstrapConfig();
    const { testDb, db } = await freshDatabase({ REGION_PACKS: 'ng' });
    try {
      const { child, exited, output } = startWorker({
        DATABASE_URL: testDb.url,
        REDIS_URL,
        REGION_PACKS: 'zz',
      });
      await untilLogged([{ child, output }], 'Worker ready');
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
  });

  it('starts with several workspaces and pauses only the one that cannot be read', async () => {
    const { REDIS_URL } = loadBootstrapConfig();
    const key = randomBytes(32).toString('base64');
    const { testDb, db } = await freshDatabase();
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
      await untilLogged([{ child, output }], 'Worker ready');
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
  });

  it(
    'applies saved settings on the next sync tick and pauses on unreadable ones',
    async () => {
      const key = randomBytes(32).toString('base64');
      const { REDIS_URL } = loadBootstrapConfig();
      const { testDb, db } = await freshDatabase({
        SCHEDULE_SYNC_SECONDS: '1',
      });
      try {
        const env = {
          DATABASE_URL: testDb.url,
          REDIS_URL,
          ENCRYPTION_KEY: key,
        };
        const { child, exited, output } = startWorker(env);
        await untilLogged([{ child, output }], 'Worker ready');
        expect(output()).toContain('classification is off');
        expect(
          await writeSettings(
            db,
            { ...testEnv(), ...env },
            DEFAULT_WORKSPACE_ID,
            { set: { LLM_MODEL: 'llama3' }, clear: [], revision: 0 },
            new Date(),
            allow,
          ),
        ).toBe('ok');
        await expect
          .poll(output, { timeout: SYNC_WAIT_MS })
          .toContain('Settings applied; classification on');
        await db
          .update(schema.workspaceSettings)
          .set({ value: 'v2.broken.value.here', revision: 3 });
        await expect
          .poll(output, { timeout: SYNC_WAIT_MS })
          .toContain('Stored settings cannot be read');
        child.kill('SIGTERM');
        expect(await exited).toBe(0);
      } finally {
        await stopWorkers();
        await db.$client.end();
        await testDb.drop();
      }
    },
    SYNCED_CASE_MS,
  );

  it(
    'keeps running while admin settings are invalid after boot, and resumes once they are fixed',
    async () => {
      const key = randomBytes(32).toString('base64');
      const { REDIS_URL } = loadBootstrapConfig();
      const { testDb, db } = await freshDatabase({
        SCHEDULE_SYNC_SECONDS: '1',
      });
      const applied = (text: string) =>
        text.split(CLASSIFICATION_OFF_LOG).length - 1;
      try {
        const [saved] = await db.select().from(schema.adminSettings);
        if (saved === undefined) throw new Error('admin settings missing');
        const { child, exited, output } = startWorker({
          DATABASE_URL: testDb.url,
          REDIS_URL,
          ENCRYPTION_KEY: key,
        });
        await untilLogged([{ child, output }], 'Worker ready');
        expect(applied(output())).toBe(1);
        await db
          .update(schema.adminSettings)
          .set({ value: '{"broken"', revision: saved.revision + 1 });
        await expect
          .poll(() => adminEvents(output(), ADMIN_SETTINGS_INVALID), {
            timeout: SYNC_WAIT_MS,
          })
          .toHaveLength(1);
        expect(child.exitCode).toBeNull();
        await db
          .update(schema.adminSettings)
          .set({ value: saved.value, revision: saved.revision + 2 });
        await expect
          .poll(() => applied(output()), { timeout: SYNC_WAIT_MS })
          .toBe(2);
        expect(
          adminEvents(output(), ADMIN_SETTINGS_INVALID),
          eventLines(output(), ADMIN_SETTINGS_INVALID),
        ).toHaveLength(1);
        child.kill('SIGTERM');
        expect(await exited).toBe(0);
      } finally {
        await stopWorkers();
        await db.$client.end();
        await testDb.drop();
      }
    },
    SYNCED_CASE_MS,
  );

  it('runs concurrent workers in their own queue namespaces and leaves nothing behind when stopped', async () => {
    const { REDIS_URL } = loadBootstrapConfig();
    const databases = await Promise.all([0, 1].map(() => freshDatabase()));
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
      await untilLogged(workers, 'Sources scheduled');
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
