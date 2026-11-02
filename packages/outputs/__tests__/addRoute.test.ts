import { randomBytes } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createLogger,
  decryptBound,
  routeContext,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addRoute } from '../src/routes/addRoute.ts';
import { readRouteOutput } from '../src/routes/readRouteOutput.ts';

const key = randomBytes(32).toString('base64');
const OTHER_WORKSPACE = '00000000-0000-4000-8000-0000000000aa';
const logger = createLogger({ name: 'test', level: 'silent' });
const slack = {
  kind: 'slack',
  webhookUrl: 'https://hooks.slack.com/services/fake-route-secret',
};
let testDb: TestDatabase;
let db: Db;
let projectId: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  const [project] = await db
    .insert(schema.projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'payments app',
    })
    .returning();
  if (!project) throw new Error('no project');
  projectId = project.id;
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('addRoute', () => {
  it('stores the output config encrypted and the match as numbers', async () => {
    const id = await addRoute(db, key, {
      projectId,
      match: { label: 'lead', minRelevance: '70' },
      output: slack,
    });
    const route = (await db.select().from(schema.routes)).find(
      (row) => row.id === id,
    );
    if (route === undefined) throw new Error('no route');
    expect(route).toMatchObject({
      outputType: 'slack',
      match: { label: 'lead', minRelevance: 70 },
    });
    expect(route.outputConfig).not.toContain('fake-route-secret');
    expect(
      JSON.parse(
        decryptBound(
          route.outputConfig,
          key,
          routeContext(DEFAULT_WORKSPACE_ID, id),
        ),
      ),
    ).toEqual(slack);
    expect(readRouteOutput(route, key, OTHER_WORKSPACE, logger)).toBeNull();
    expect(readRouteOutput(route, key, DEFAULT_WORKSPACE_ID, logger)).toEqual(
      slack,
    );
  });

  it('stores a trimmed name and rejects one that is too long', async () => {
    const id = await addRoute(db, key, {
      projectId,
      name: '  Product inbox ',
      match: {},
      output: slack,
    });
    const route = (await db.select().from(schema.routes)).find(
      (row) => row.id === id,
    );
    expect(route?.name).toBe('Product inbox');
    await expect(
      addRoute(db, key, {
        projectId,
        name: 'x'.repeat(81),
        match: {},
        output: slack,
      }),
    ).rejects.toThrow();
  });

  it.each([
    { match: { label: 'Not A Label' }, output: slack },
    { match: { minRelevance: '101' }, output: slack },
    { match: { unknown: 'field' }, output: slack },
    { match: {}, output: { kind: 'slack', webhookUrl: 'http://insecure' } },
    {
      match: {},
      output: { kind: 'webhook', url: 'https://x.io', secret: 'short' },
    },
  ])('rejects an invalid route %#', async (route) => {
    await expect(addRoute(db, key, { projectId, ...route })).rejects.toThrow();
  });
});
