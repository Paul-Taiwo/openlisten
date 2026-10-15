import { randomBytes } from 'node:crypto';

import {
  createDb,
  decryptSecret,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addRoute } from '../src/routes/addRoute.ts';

const key = randomBytes(32).toString('base64');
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
    .values({ name: 'Zuripay', description: 'payments app' })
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
    expect(route).toMatchObject({
      outputType: 'slack',
      match: { label: 'lead', minRelevance: 70 },
    });
    expect(route?.outputConfig).not.toContain('fake-route-secret');
    expect(JSON.parse(decryptSecret(route?.outputConfig ?? '', key))).toEqual(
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
