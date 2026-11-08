import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmod,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { superAdminMcpTokenSchema, errorCodeSchema } from '../src/schemas.ts';
import { accountDigest } from '../src/accounts/accountDigest.ts';
import { createMcpTokens } from '../src/accounts/createMcpTokens.ts';
import { createLogger } from '../src/logger/createLogger.ts';
import { issueSuperAdminMcpToken } from '../src/accounts/issueSuperAdminMcpToken.ts';
import { readProtectedFile } from '../src/accounts/readProtectedFile.ts';
import {
  ACCOUNT_WEB_NAMESPACE,
  DEFAULT_WORKSPACE_ID,
  MCP_MAX_WORKSPACE_TOKENS,
} from '../src/constants.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { loadBootstrapConfig } from '../src/config/loadBootstrapConfig.ts';
import { createDb } from '../src/db/createDb.ts';
import {
  mcpTokens,
  memberships,
  securityEvents,
  sessions,
  users,
  workspaces,
} from '../src/db/schema.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { PROCESS_TEST_TIMEOUT_MS } from './process/ownedProcess.ts';
import { testPasswordHasher } from '../src/testing/testPasswordHasher.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import { testEnv } from '../src/testing/testEnv.ts';

vi.setConfig({ testTimeout: PROCESS_TEST_TIMEOUT_MS });

const failures = vi.hoisted(() => ({ output: false, close: false }));
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const file = await actual.open(...args);
      if (failures.output && String(args[0]).endsWith('/output-token'))
        vi.spyOn(file, 'writeFile').mockRejectedValue(
          new Error('invented delivery failure'),
        );
      if (failures.close && String(args[0]).endsWith('/output-token'))
        vi.spyOn(file, 'close').mockRejectedValueOnce(
          new Error('invented close failure'),
        );
      return file;
    },
  };
});

const CHILD_TIMEOUT_MS = 20_000;

const fileDiagnostics: string[] = [];
const fileLogger = createLogger({
  name: 'test-protected-file',
  destination: {
    write: (line) => {
      fileDiagnostics.push(line);
    },
  },
});

const PASSWORD = 'invented-super-admin-password';
const prefix = `test-mcp-cli-${randomUUID()}`;
const namespace = `test:mcp-super-admin:${randomUUID()}`;
const redis = createRedis(loadConfig().REDIS_URL);
const root = fileURLToPath(new URL('../../../', import.meta.url));
const egress = fileURLToPath(
  new URL('../__tests__/egress/egressSetup.ts', import.meta.url),
);
const denyEnv = fileURLToPath(
  new URL(
    '../../../packages/core/__tests__/process/denyRepositoryEnv.ts',
    import.meta.url,
  ),
);
const loader = join(root, 'node_modules/tsx/dist/loader.mjs');
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let dir: string;
let email: string;
let passwordHash: string;
let userId: string;
const now = () => new Date();
const owned = new Set<number>();
const pending = new Set<Promise<void>>();

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await initializeSettings(db);
  passwordHash = await testPasswordHasher().hash(PASSWORD);
});

beforeEach(async () => {
  fileDiagnostics.length = 0;
  failures.output = false;
  failures.close = false;
  dir = await mkdtemp(join(tmpdir(), 'openlisten-mcp-cli-'));
  await db.delete(users);
  await db.delete(securityEvents);
  userId = randomUUID();
  email = `${userId}@example.test`;
  await db.insert(users).values({
    id: userId,
    email,
    passwordHash,
    passwordChangedAt: now(),
    superAdmin: true,
  });
  await db
    .insert(memberships)
    .values({ userId, workspaceId: DEFAULT_WORKSPACE_ID, role: 'owner' });
  await writeFile(join(dir, 'password'), `${PASSWORD}\n`, { mode: 0o600 });
});

afterEach(async () => {
  for (const pid of owned) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch (error) {
      if (errorCodeSchema.safeParse(error).data?.code !== 'ESRCH') throw error;
    }
  }
  owned.clear();
  await Promise.all(pending);
  await rm(dir, { recursive: true, force: true });
});

afterAll(async () => {
  for (const pattern of [
    `${namespace}:*`,
    `${ACCOUNT_WEB_NAMESPACE}:${prefix}:mcp-issue:*`,
  ]) {
    const keys = await redis.keys(pattern);
    if (keys.length > 0) await redis.del(...keys);
  }
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

function options() {
  return {
    db,
    redis,
    now,
    namespace,
    env: testEnv(),
    passwords: testPasswordHasher(),
  };
}
function request(extra = {}) {
  return superAdminMcpTokenSchema.parse({
    email,
    workspaceId: DEFAULT_WORKSPACE_ID,
    name: 'Invented client',
    scopes: ['read'],
    passwordFile: join(dir, 'password'),
    outputFile: join(dir, 'output-token'),
    ...extra,
  });
}

async function command(args: string[]) {
  const child = spawn('pnpm', ['mcp:issue', ...args], {
    cwd: root,
    detached: true,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      DATABASE_URL: database.url,
      REDIS_URL: testEnv().REDIS_URL,
      NODE_OPTIONS: `--import ${loader} --import ${egress} --import ${denyEnv}`,
    },
  });
  const { pid } = child;
  if (pid !== undefined) owned.add(pid);
  const closed = new Promise<void>((resolve) =>
    child.once('close', () => {
      resolve();
    }),
  );
  pending.add(closed);
  void closed.then(() => pending.delete(closed));
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  const kill = () => {
    if (pid !== undefined) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch (error) {
        if (errorCodeSchema.safeParse(error).data?.code !== 'ESRCH')
          throw error;
      }
    }
  };
  const timer = setTimeout(kill, CHILD_TIMEOUT_MS);
  return new Promise<{ code: number | null; output: string }>(
    (resolve, reject) => {
      child.once('error', (error) => {
        clearTimeout(timer);
        kill();
        reject(error);
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        kill();
        if (pid !== undefined) owned.delete(pid);
        resolve({ code, output });
      });
    },
  );
}

describe('super admin MCP issuance and protected credentials', () => {
  it('keeps a stray global bearer out of bootstrap config', () => {
    const source = testEnv({ MCP_BEARER_TOKEN: 'invented-retired-secret' });
    expect(loadBootstrapConfig(source)).not.toHaveProperty('MCP_BEARER_TOKEN');
  });
  it('reads only bounded owner-only regular files and refuses links and unsafe modes', async () => {
    const path = join(dir, 'password');
    expect(await readProtectedFile(path, 1024, fileLogger)).toBe(PASSWORD);
    for (const mode of [0o640, 0o604, 0o620]) {
      await chmod(path, mode);
      expect(await readProtectedFile(path, 1024, fileLogger)).toBeNull();
    }
    await chmod(path, 0o600);
    await symlink(path, join(dir, 'link'));
    expect(
      await readProtectedFile(join(dir, 'link'), 1024, fileLogger),
    ).toBeNull();
    expect(await readProtectedFile(dir, 1024, fileLogger)).toBeNull();
    expect(await readProtectedFile(path, 3, fileLogger)).toBeNull();
    expect(
      await readProtectedFile(join(dir, 'absent'), 1024, fileLogger),
    ).toBeNull();
  });

  it('reports file I/O diagnostics without exposing its path or contents', async () => {
    const missing = join(dir, 'invented-sensitive-filename');
    expect(await readProtectedFile(missing, 1024, fileLogger)).toBeNull();
    expect(fileDiagnostics.join('')).toContain('ENOENT');
    expect(fileDiagnostics.join('')).toContain(
      'Protected credential file could not be read',
    );
    expect(fileDiagnostics.join('')).not.toContain(missing);
    expect(fileDiagnostics.join('')).not.toContain(
      'invented-sensitive-filename',
    );
    expect(fileDiagnostics.join('')).not.toContain(PASSWORD);
  });

  it('delivers a token once to a new 0600 file and always revokes the temporary session', async () => {
    const result = await issueSuperAdminMcpToken(options(), request());
    expect(result.status).toBe('issued');
    const path = join(dir, 'output-token');
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    const token = (await readFile(path, 'utf8')).trim();
    expect(token).toMatch(/^olt_[A-Za-z0-9_-]{43}$/);
    expect(await createMcpTokens(options()).resolve(token)).not.toBeNull();
    expect(JSON.stringify(result)).not.toContain(token);
    expect(
      (await db.select().from(sessions)).every((row) => row.revokedAt !== null),
    ).toBe(true);
    await expect(
      issueSuperAdminMcpToken(options(), request()),
    ).rejects.toThrow();
    expect(await db.select().from(mcpTokens)).toHaveLength(1);
    expect(await readFile(path, 'utf8')).toBe(`${token}\n`);
  });

  it('removes an exclusively reserved output after issuance refuses so a corrected retry succeeds', async () => {
    const output = join(dir, 'output-token');
    const foreignWorkspace = randomUUID();
    await db
      .insert(workspaces)
      .values({ id: foreignWorkspace, name: 'Invented foreign workspace' });
    expect(
      await issueSuperAdminMcpToken(
        options(),
        request({ workspaceId: foreignWorkspace }),
      ),
    ).toEqual({ status: 'failed' });
    await expect(stat(output)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await db.select().from(mcpTokens)).toEqual([]);
    expect(await issueSuperAdminMcpToken(options(), request())).toMatchObject({
      status: 'issued',
    });
    expect((await readFile(output, 'utf8')).trim()).toMatch(
      /^olt_[A-Za-z0-9_-]{43}$/,
    );
  });

  it('reports a full workspace token allowance apart from other refusals', async () => {
    await db.insert(mcpTokens).values(
      Array.from({ length: MCP_MAX_WORKSPACE_TOKENS }, (unused, index) => ({
        workspaceId: DEFAULT_WORKSPACE_ID,
        createdBy: userId,
        name: `Invented ${String(index)}`,
        tokenDigest: accountDigest(randomUUID()),
        scopes: ['read' as const],
        expiresAt: new Date(now().getTime() + 60 * 60_000),
      })),
    );
    expect(await issueSuperAdminMcpToken(options(), request())).toEqual({
      status: 'limit',
    });
    await expect(stat(join(dir, 'output-token'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('refuses wrong passwords, non-super-admins, foreign membership and extra creator fields', async () => {
    await writeFile(join(dir, 'password'), 'invented-wrong-password', {
      mode: 0o600,
    });
    expect(await issueSuperAdminMcpToken(options(), request())).toEqual({
      status: 'failed',
    });
    await writeFile(join(dir, 'password'), PASSWORD);
    await db.update(users).set({ superAdmin: false });
    expect(await issueSuperAdminMcpToken(options(), request())).toEqual({
      status: 'failed',
    });
    await db.update(users).set({ superAdmin: true });
    expect(
      await issueSuperAdminMcpToken(
        options(),
        request({ workspaceId: randomUUID() }),
      ),
    ).toEqual({ status: 'failed' });
    expect(() => request({ createdBy: randomUUID() })).toThrow();
    expect(await db.select().from(mcpTokens)).toEqual([]);
    expect(
      (await db.select().from(sessions)).every((row) => row.revokedAt !== null),
    ).toBe(true);
  });

  it.each(['write', 'close'] as const)(
    'revokes the new token if delivering its plaintext fails at %s',
    async (failure) => {
      failures.output = failure === 'write';
      failures.close = failure === 'close';
      const result = await issueSuperAdminMcpToken(options(), request());
      expect(result).toMatchObject({
        status: 'delivery-failed',
        revoked: true,
      });
      const [row] = await db.select().from(mcpTokens);
      expect(row?.revokedAt).not.toBeNull();
      await expect(stat(join(dir, 'output-token'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      failures.output = false;
      failures.close = false;
      expect(await issueSuperAdminMcpToken(options(), request())).toMatchObject(
        {
          status: 'issued',
        },
      );
      expect(
        (await db.select().from(sessions)).every(
          (row) => row.revokedAt !== null,
        ),
      ).toBe(true);
    },
  );

  it('runs the real root command without printing a password, plaintext or digest', async () => {
    const infra = join(dir, 'infra');
    await writeFile(
      infra,
      `DATABASE_URL=${database.url}\nREDIS_URL=${testEnv().REDIS_URL ?? ''}\nQUEUE_PREFIX=${prefix}\n`,
      { mode: 0o600 },
    );
    const args = [
      '--infra-env',
      infra,
      '--email',
      email,
      '--workspace',
      DEFAULT_WORKSPACE_ID,
      '--name',
      'Invented CLI',
      '--scopes',
      'read,triage',
      '--days',
      '7',
      '--password-file',
      join(dir, 'password'),
      '--out',
      join(dir, 'output-token'),
    ];
    const result = await command(args);
    expect(result.code, result.output).toBe(0);
    const token = (await readFile(join(dir, 'output-token'), 'utf8')).trim();
    expect(result.output).not.toContain(PASSWORD);
    expect(result.output).not.toContain(token);
    expect(result.output).not.toContain(accountDigest(token));
    expect(result.output).toContain('MCP token saved');
    expect(
      (await db.select().from(sessions)).every((row) => row.revokedAt !== null),
    ).toBe(true);
    const failed = await command(args);
    expect(failed.code).toBe(1);
    expect(failed.output).not.toContain(token);
    expect(failed.output).not.toContain(PASSWORD);
  }, 30_000);

  it('refuses bad flags before reading default configuration', async () => {
    for (const args of [['--bogus'], ['unexpected'], []]) {
      const result = await command(args);
      expect(result.code).toBe(2);
      expect(result.output).not.toContain('EOPENLISTENENVGUARD');
      expect(result.output).not.toContain(PASSWORD);
    }
  }, 30_000);
});
