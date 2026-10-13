import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { loadConfig } from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { describe, expect, it } from 'vitest';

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

  it('applies migrations, connects queues and exits cleanly on SIGTERM', async () => {
    const testDb = await createTestDatabase();
    try {
      const { REDIS_URL } = loadConfig();
      const { child, exited, output } = startWorker({
        DATABASE_URL: testDb.url,
        REDIS_URL,
      });
      await expect
        .poll(output, { timeout: 15_000 })
        .toContain('Queues connected: poll-source, classify, alerts, briefs');
      expect(output()).toContain('Migrations applied');
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      await testDb.drop();
    }
  }, 30_000);
});
