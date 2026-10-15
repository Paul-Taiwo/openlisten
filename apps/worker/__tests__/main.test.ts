import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { randomBytes } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  loadConfig,
  schema,
  writeSettings,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { describe, expect, it } from 'vitest';

const allow = { authorize: () => Promise.resolve(true) };
const workerDir = fileURLToPath(new URL('..', import.meta.url));
const tsx = fileURLToPath(new URL('../node_modules/.bin/tsx', import.meta.url));

const startWorker = (env: NodeJS.ProcessEnv) => {
  const child = spawn(tsx, ['src/main.ts'], {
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

describe('worker startup', () => {
  it('exits with a clear error when DATABASE_URL is missing', async () => {
    const { REDIS_URL } = loadConfig();
    const { exited, output } = startWorker({ REDIS_URL });
    expect(await exited).not.toBe(0);
    expect(output()).toContain('DATABASE_URL is missing');
  });

  it('exits with a clear error when an active region pack is invalid', async () => {
    const { DATABASE_URL, REDIS_URL } = loadConfig();
    const { exited, output } = startWorker({
      DATABASE_URL,
      REDIS_URL,
      REGION_PACKS: 'zz',
    });
    expect(await exited).not.toBe(0);
    expect(output()).toContain('Region pack zz');
  });

  it('applies migrations, connects queues and exits cleanly on SIGTERM', async () => {
    const testDb = await createTestDatabase();
    try {
      const { REDIS_URL } = loadConfig();
      const { child, exited, output } = startWorker({
        DATABASE_URL: testDb.url,
        REDIS_URL,
        REGION_PACKS: 'ng',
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
      await testDb.drop();
    }
  }, 30_000);

  it('applies saved settings on the next sync tick and pauses on unreadable ones', async () => {
    const testDb = await createTestDatabase();
    const key = randomBytes(32).toString('base64');
    const db = createDb(testDb.url);
    try {
      const { REDIS_URL } = loadConfig();
      const env = {
        DATABASE_URL: testDb.url,
        REDIS_URL,
        ENCRYPTION_KEY: key,
        SCHEDULE_SYNC_SECONDS: '1',
      };
      const { child, exited, output } = startWorker(env);
      await expect.poll(output, { timeout: 15_000 }).toContain('Worker ready');
      expect(output()).toContain('classification is off');
      expect(
        await writeSettings(
          db,
          { ...process.env, ...env },
          DEFAULT_WORKSPACE_ID,
          { set: { LLM_MODEL: 'llama3' }, clear: [], revision: 0 },
          new Date(),
          allow,
        ),
      ).toBe('ok');
      await expect
        .poll(output, { timeout: 15_000 })
        .toContain('Settings applied; classification on');
      await db
        .update(schema.workspaceSettings)
        .set({ value: 'v2.broken.value.here', revision: 2 });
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
