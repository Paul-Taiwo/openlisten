import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  briefs,
  budgets,
  mentions,
  projects,
  sources,
  spikeDeliveries,
  spikes,
} from '../src/db/schema.ts';
import { z } from 'zod';

import { loadSampleData } from '../src/samples/loadSampleData.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type { Db, DbTransaction, TestDatabase } from '../src/types.ts';

let testDb: TestDatabase;
let db: Db;
const now = new Date('2026-10-29T12:00:00Z');
const allow = () => Promise.resolve(true);
const pileOnsSchema = z.object({
  pileOns: z.array(z.object({ detectedAt: z.coerce.date() })).default([]),
});

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

beforeEach(async () => {
  await db.delete(projects);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

function load(connection: Db = db, authorize = allow) {
  return loadSampleData(connection, {
    workspaceId: DEFAULT_WORKSPACE_ID,
    now,
    authorize,
  });
}

async function sampleProjects() {
  return db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, DEFAULT_WORKSPACE_ID),
        eq(projects.sample, true),
      ),
    );
}

describe('sample data', () => {
  it('creates one complete, paused sample project and returns it again on rerun', async () => {
    const first = await load();
    const second = await load();
    expect(second).toBe(first);
    expect(await sampleProjects()).toEqual([
      expect.objectContaining({ id: first, sample: true, draft: false }),
    ]);
    const projectId = first ?? '';
    const seededSources = await db
      .select()
      .from(sources)
      .where(eq(sources.projectId, projectId));
    expect(seededSources.length).toBeGreaterThan(0);
    expect(seededSources.every((source) => !source.enabled)).toBe(true);
    expect(
      (
        await db
          .select()
          .from(mentions)
          .where(eq(mentions.projectId, projectId))
      ).length,
    ).toBeGreaterThan(20);
    expect(
      await db.select().from(briefs).where(eq(briefs.projectId, projectId)),
    ).toHaveLength(3);
    expect(
      await db.select().from(budgets).where(eq(budgets.projectId, projectId)),
    ).toHaveLength(2);
  });

  it('adds one inert spike tied to the pile-on, and today’s brief carries it', async () => {
    const projectId = await load();
    if (projectId === null) throw new Error('Sample was not loaded');
    const [first] = await db
      .select()
      .from(spikes)
      .where(eq(spikes.projectId, projectId));
    if (first === undefined) throw new Error('Sample spike was not saved');
    expect(first.cooldownUntil.getTime()).toBeGreaterThan(now.getTime());
    expect(first.detectedAt.getTime()).toBeLessThan(now.getTime());
    await loadSampleData(db, {
      workspaceId: DEFAULT_WORKSPACE_ID,
      now: new Date(now.getTime() + 60_000),
      authorize: allow,
    });
    expect(
      await db.select().from(spikes).where(eq(spikes.projectId, projectId)),
    ).toEqual([first]);
    expect(await db.select().from(spikeDeliveries)).toEqual([]);
    const pileOns = (
      await db.select().from(briefs).where(eq(briefs.projectId, projectId))
    ).flatMap(({ data }) => pileOnsSchema.parse(data).pileOns);
    expect(pileOns).toEqual([{ detectedAt: first.detectedAt }]);
  });

  it('creates one project when two loads race', async () => {
    const [first, second] = await Promise.all([load(), load()]);
    expect(first).toBe(second);
    expect(await sampleProjects()).toHaveLength(1);
  });

  it('leaves a real project with the same name alone', async () => {
    const [real] = await db
      .insert(projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Zuripay (sample)',
        description: 'A real project that happens to share the name',
      })
      .returning();
    const sampleId = await load();
    expect(sampleId).not.toBe(real?.id);
    const [after] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, real?.id ?? ''));
    expect(after).toEqual(real);
  });

  it('writes nothing when the caller is no longer authorized after the lock', async () => {
    expect(await load(db, () => Promise.resolve(false))).toBeNull();
    expect(await sampleProjects()).toEqual([]);
  });

  it('rolls back everything when an insert fails part way', async () => {
    const failing: Db = Object.assign(Object.create(db) as Db, {
      transaction: (...[work, config]: Parameters<Db['transaction']>) =>
        db.transaction((tx) => {
          let inserts = 0;
          const broken: DbTransaction = Object.assign(
            Object.create(tx) as DbTransaction,
            {
              insert: (...args: Parameters<DbTransaction['insert']>) => {
                inserts += 1;
                if (inserts === 5) throw new Error('invented insert failure');
                return tx.insert(...args);
              },
            },
          );
          return work(broken);
        }, config),
    });
    await expect(load(failing)).rejects.toThrow('invented insert failure');
    expect(await sampleProjects()).toEqual([]);
    expect(await db.select().from(mentions)).toEqual([]);
  });
});
