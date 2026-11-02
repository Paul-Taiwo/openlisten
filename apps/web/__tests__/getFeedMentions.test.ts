import { randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { getFeedMentions } from '../lib/feed/queries/getFeedMentions.ts';
import { feedParamsSchema } from '../lib/schemas.ts';

const { mockServerDb } = vi.hoisted(() => ({ mockServerDb: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));

const { mentions, projects } = schema;
const NOW = new Date('2026-10-14T12:00:00Z');

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
let doneId: string;
let copyId: string;
let debitId: string;

async function add(
  externalId: string,
  values: Partial<typeof mentions.$inferInsert>,
): Promise<string> {
  const [row] = await db
    .insert(mentions)
    .values({
      projectId,
      sourceType: 'x',
      externalId,
      url: `https://example.com/${externalId}`,
      text: `post ${externalId}`,
      createdAt: new Date('2026-10-14T11:00:00Z'),
      contentHash: externalId,
      ...values,
    })
    .returning({ id: mentions.id });
  if (row === undefined) throw new Error('mention insert returned no row');
  return row.id;
}

async function ids(params: Record<string, string>): Promise<string[]> {
  const { mentions: rows } = await getFeedMentions(
    projectId,
    feedParamsSchema.parse(params),
    NOW,
  );
  return rows.map((row) => row.url.replace('https://example.com/', ''));
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'payments',
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('project insert returned no row');
  projectId = project.id;
  const debit = await add('debit', {
    text: 'Zuripay charged me twice',
    label: 'double_debit',
    parentLabel: 'complaint',
    relevance: 94,
    createdAt: new Date('2026-10-14T11:50:00Z'),
  });
  debitId = debit;
  copyId = await add('debit-copy', {
    sourceType: 'rss',
    author: 'Payments newsletter',
    text: 'Zuripay charged me twice',
    duplicateOf: debit,
    createdAt: new Date('2026-10-14T11:55:00Z'),
  });
  await add('bug', {
    sourceType: 'github',
    text: 'Webhook signature fails',
    label: 'bug',
    parentLabel: 'bug',
    relevance: 91,
    createdAt: new Date('2026-10-14T11:40:00Z'),
  });
  doneId = await add('done', {
    label: 'praise',
    parentLabel: 'praise',
    relevance: 70,
    handled: true,
  });
  await add('new', { createdAt: new Date('2026-10-14T11:59:00Z') });
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('feedMentions with a linked mention', () => {
  it('includes a linked mention the filters would hide, and focuses it', async () => {
    const result = await getFeedMentions(
      projectId,
      feedParamsSchema.parse({ mention: doneId }),
      NOW,
    );
    expect(result.mentions[0]?.id).toBe(doneId);
    expect(result).toMatchObject({ focusId: doneId, missingMention: false });
  });

  it('focuses the original when the link names a copy', async () => {
    const result = await getFeedMentions(
      projectId,
      feedParamsSchema.parse({ mention: copyId }),
      NOW,
    );
    expect(result.focusId).toBe(debitId);
    expect(result.mentions.map((row) => row.id)).not.toContain(copyId);
  });

  it('reports a linked mention that does not exist in the project', async () => {
    const result = await getFeedMentions(
      projectId,
      feedParamsSchema.parse({
        mention: '00000000-0000-4000-8000-000000000000',
      }),
      NOW,
    );
    expect(result.missingMention).toBe(true);
  });
});

describe('feedMentions with a link into another workspace', () => {
  async function foreignRows() {
    const [workspace] = await db
      .insert(schema.workspaces)
      .values({ name: 'Ledgerly' })
      .returning({ id: schema.workspaces.id });
    if (workspace === undefined) throw new Error('setup');
    const [foreign] = await db
      .insert(projects)
      .values({
        workspaceId: workspace.id,
        name: 'Ledgerly',
        description: 'banking',
      })
      .returning({ id: projects.id });
    if (foreign === undefined) throw new Error('setup');
    const row = async (
      externalId: string,
      values: Partial<typeof mentions.$inferInsert>,
    ) => {
      const [saved] = await db
        .insert(mentions)
        .values({
          projectId: foreign.id,
          sourceType: 'reddit',
          externalId,
          url: `https://example.com/${externalId}`,
          author: 'invented-ledgerly-author',
          text: 'invented private Ledgerly text',
          createdAt: new Date('2026-10-14T11:58:00Z'),
          contentHash: externalId,
          ...values,
        })
        .returning({ id: mentions.id });
      if (saved === undefined) throw new Error('setup');
      return saved.id;
    };
    const original = await row(`ledgerly-${randomUUID()}`, {});
    const copy = await row(`ledgerly-copy-${randomUUID()}`, {
      duplicateOf: original,
    });
    const forgedCopy = await row(`ledgerly-forged-${randomUUID()}`, {
      duplicateOf: debitId,
    });
    return {
      workspace: workspace.id,
      project: foreign.id,
      original,
      copy,
      forgedCopy,
    };
  }

  it("answers B's original or copy like an absent mention and shows none of B's rows or copies", async () => {
    const foreign = await foreignRows();
    try {
      const absent = randomUUID();
      const read = (mention: string) =>
        getFeedMentions(projectId, feedParamsSchema.parse({ mention }), NOW);
      const missing = await read(absent);
      expect(missing).toMatchObject({ missingMention: true, focusId: absent });
      for (const linked of [foreign.original, foreign.copy]) {
        const result = await read(linked);
        expect({ ...result, focusId: absent }).toEqual(missing);
        const shown = JSON.stringify(result.mentions);
        for (const hidden of [
          foreign.original,
          foreign.copy,
          foreign.forgedCopy,
          'invented-ledgerly-author',
          'invented private Ledgerly text',
        ])
          expect(shown).not.toContain(hidden);
      }
      const [crossLinked] = await db
        .insert(mentions)
        .values({
          projectId,
          sourceType: 'x',
          externalId: `cross-${randomUUID()}`,
          url: 'https://example.com/cross',
          text: 'post cross',
          createdAt: new Date('2026-10-14T11:57:00Z'),
          contentHash: `cross-${randomUUID()}`,
          duplicateOf: foreign.original,
        })
        .returning({ id: mentions.id });
      if (crossLinked === undefined) throw new Error('setup');
      try {
        const viaOwnCopy = await read(crossLinked.id);
        expect({ ...viaOwnCopy, focusId: absent }).toEqual(missing);
        expect(JSON.stringify(viaOwnCopy.mentions)).not.toContain(
          foreign.original,
        );
      } finally {
        await db.delete(mentions).where(eq(mentions.id, crossLinked.id));
      }
      const theirs = await getFeedMentions(
        foreign.project,
        feedParamsSchema.parse({ mention: foreign.copy }),
        NOW,
      );
      expect(theirs).toMatchObject({
        focusId: foreign.original,
        missingMention: false,
      });
      expect(
        theirs.mentions.find((row) => row.id === foreign.original)?.copies,
      ).toEqual([{ sourceType: 'reddit', author: 'invented-ledgerly-author' }]);
      const own = await read(copyId);
      expect(own).toMatchObject({ focusId: debitId, missingMention: false });
      expect(own.mentions.find((row) => row.id === debitId)?.copies).toEqual([
        { sourceType: 'rss', author: 'Payments newsletter' },
      ]);
    } finally {
      await db
        .delete(schema.workspaces)
        .where(eq(schema.workspaces.id, foreign.workspace));
    }
  });
});

describe('feedMentions', () => {
  it('lists open originals newest first, with copies attached', async () => {
    const { mentions: rows } = await getFeedMentions(
      projectId,
      feedParamsSchema.parse({}),
      NOW,
    );
    expect(
      rows.map((row) => row.url.replace('https://example.com/', '')),
    ).toEqual(['new', 'debit', 'bug']);
    expect(rows[1]?.copies).toEqual([
      { sourceType: 'rss', author: 'Payments newsletter' },
    ]);
  });

  it('switches between open, handled and all', async () => {
    expect(await ids({ status: 'handled' })).toEqual(['done']);
    expect(await ids({ status: 'all' })).toEqual([
      'new',
      'debit',
      'bug',
      'done',
    ]);
  });

  it('matches a core label against its pack sub-labels', async () => {
    expect(await ids({ label: 'complaint' })).toEqual(['debit']);
    expect(await ids({ label: 'double_debit' })).toEqual(['debit']);
  });

  it('filters by source, minimum relevance and search text', async () => {
    expect(await ids({ source: 'github' })).toEqual(['bug']);
    expect(await ids({ min: '92' })).toEqual(['debit']);
    expect(await ids({ q: 'signature' })).toEqual(['bug']);
  });

  it('sorts by relevance with unclassified mentions last', async () => {
    expect(await ids({ sort: 'relevance' })).toEqual(['debit', 'bug', 'new']);
  });
});

describe('feedParamsSchema', () => {
  it('falls back to the open, latest, unfiltered feed on bad input', () => {
    expect(
      feedParamsSchema.parse({
        status: 'deleted',
        sort: ['latest', 'relevance'],
        label: 'DROP TABLE',
        source: 'linkedin',
        min: '500',
      }),
    ).toEqual({
      status: 'open',
      sort: 'latest',
      q: '',
      label: null,
      source: null,
      min: 0,
      mention: null,
    });
  });
});
