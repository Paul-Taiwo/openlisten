import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_WORKSPACE_ID,
  PROVIDER_CLEANUP_LISTED,
} from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  oauthApplications,
  projects,
  providerCleanup,
} from '../src/db/schema.ts';
import { readProviderCleanup } from '../src/oauth/readProviderCleanup.ts';
import { recordProviderCleanup } from '../src/oauth/recordProviderCleanup.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import type { CleanupCursor, CleanupView } from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const env = testEnv({ ENCRYPTION_KEY: KEY });
const AT = new Date('2026-10-20T10:00:00Z');

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
let otherProjectId: string;
let discordApp: string;
let slackApp: string;

async function project(name: string) {
  const [row] = await db
    .insert(projects)
    .values({ workspaceId: DEFAULT_WORKSPACE_ID, name, description: name })
    .returning({ id: projects.id });
  return row?.id ?? '';
}

function discord(owner: string, channelId: string, now = AT) {
  return db.transaction((tx) =>
    recordProviderCleanup(tx, KEY, {
      provider: 'discord',
      applicationId: discordApp,
      projectId: owner,
      sourceKind: 'connection',
      sourceId: crypto.randomUUID(),
      sourceGeneration: 1,
      payload: {
        operation: 'discord-webhook-delete',
        webhookId: '1234',
        webhookToken: 'invented-token',
      },
      target: `Server ID 66 · Channel ID ${channelId}`,
      now,
    }),
  );
}

async function everything(owner: string) {
  const seen: CleanupView[] = [];
  let cursor: CleanupCursor | null = null;
  for (let pages = 0; pages < 10; pages += 1) {
    const page = await readProviderCleanup(db, env, owner, cursor);
    seen.push(...page.items);
    expect(page.items.length).toBeLessThanOrEqual(PROVIDER_CLEANUP_LISTED);
    if (page.next === null) break;
    cursor = page.next;
  }
  return seen;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  projectId = await project('Zuripay');
  otherProjectId = await project('Elsewhere');
  for (const provider of ['discord', 'slack'] as const) {
    const [app] = await db
      .insert(oauthApplications)
      .values({ provider, generation: 1, enabled: true, secrets: 'x' })
      .returning({ id: oauthApplications.id });
    if (provider === 'discord') discordApp = app?.id ?? '';
    else slackApp = app?.id ?? '';
  }
});

beforeEach(async () => {
  await db.delete(providerCleanup);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('readProviderCleanup', () => {
  it('reaches every record across pages, including equal timestamps, and only for its project', async () => {
    for (let index = 0; index < PROVIDER_CLEANUP_LISTED + 5; index += 1)
      await discord(projectId, String(index));
    await discord(otherProjectId, 'foreign');
    const seen = await everything(projectId);
    expect(seen).toHaveLength(PROVIDER_CLEANUP_LISTED + 5);
    expect(new Set(seen.map((item) => item.id)).size).toBe(seen.length);
    expect(seen.some((item) => item.target?.includes('foreign'))).toBe(false);
  });

  it('names each target and never returns tokens or payloads', async () => {
    await discord(projectId, '55');
    await discord(projectId, '77');
    const { items } = await readProviderCleanup(db, env, projectId, null);
    expect(items.map((item) => item.target).sort()).toEqual([
      'Server ID 66 · Channel ID 55',
      'Server ID 66 · Channel ID 77',
    ]);
    expect(JSON.stringify(items)).not.toContain('invented-token');
    expect(JSON.stringify(items)).not.toContain('payload');
  });

  it('returns a Slack configuration link only, and nothing for evidence it cannot read', async () => {
    await db.transaction((tx) =>
      recordProviderCleanup(tx, KEY, {
        provider: 'slack',
        applicationId: slackApp,
        projectId,
        sourceKind: 'connection',
        sourceId: crypto.randomUUID(),
        sourceGeneration: 1,
        payload: {
          operation: 'slack-manual',
          configurationUrl: 'https://northwind.slack.com/services/B1',
        },
        target: null,
        now: AT,
      }),
    );
    const { items } = await readProviderCleanup(db, env, projectId, null);
    expect(items[0]).toMatchObject({
      configurationUrl: 'https://northwind.slack.com/services/B1',
      target: null,
    });
    const keyless = await readProviderCleanup(
      db,
      testEnv({ ENCRYPTION_KEY: randomBytes(32).toString('base64') }),
      projectId,
      null,
    );
    expect(keyless.items[0]?.configurationUrl).toBeNull();
  });
});
