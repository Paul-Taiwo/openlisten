import { randomBytes } from 'node:crypto';

import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { OAUTH_APPLICATION_SAVED } from '../src/constants.ts';
import { decryptBound } from '../src/crypto/decryptBound.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { oauthApplicationContext } from '../src/crypto/oauthApplicationContext.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { oauthApplications, securityEvents, users } from '../src/db/schema.ts';
import { readOAuthApplications } from '../src/oauth/readOAuthApplications.ts';
import { saveOAuthApplication } from '../src/oauth/saveOAuthApplication.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import type { OAuthApplicationChange } from '../src/types.ts';

const AT = new Date('2026-10-20T10:00:00Z');
const KEY = randomBytes(32).toString('base64');
const env = testEnv({ ENCRYPTION_KEY: KEY });
const allow = () => Promise.resolve(true);

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let actorUserId: string;

const change = (
  overrides: Partial<OAuthApplicationChange> = {},
): OAuthApplicationChange => ({
  provider: 'slack',
  applicationId: null,
  revision: null,
  clientId: 'client-one',
  clientSecret: 'secret-one',
  enabled: true,
  ...overrides,
});

const save = (
  input: OAuthApplicationChange,
  options: { acknowledged?: boolean; authorize?: () => Promise<boolean> } = {},
) =>
  saveOAuthApplication(db, env, input, {
    acknowledged: options.acknowledged ?? false,
    actorUserId,
    now: AT,
    authorize: options.authorize ?? allow,
  });

const rows = () =>
  db
    .select()
    .from(oauthApplications)
    .orderBy(asc(oauthApplications.generation));

async function current() {
  const [summary] = (await readOAuthApplications(db, env)).filter(
    (app) => app.provider === 'slack',
  );
  if (summary === undefined) throw new Error('no slack summary');
  return summary;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  const [user] = await db
    .insert(users)
    .values({
      email: 'super-admin@example.test',
      passwordHash: 'unused',
      superAdmin: true,
      passwordChangedAt: AT,
    })
    .returning({ id: users.id });
  if (user === undefined) throw new Error('user insert returned no row');
  actorUserId = user.id;
});

beforeEach(async () => {
  await db.delete(securityEvents);
  await db.delete(oauthApplications);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('saveOAuthApplication', () => {
  it('creates generation 1, sealed to its own id and provider, and audits it', async () => {
    expect(await save(change())).toBe('ok');
    const [row] = await rows();
    expect(row).toMatchObject({
      provider: 'slack',
      generation: 1,
      revision: 1,
      isCurrent: true,
      enabled: true,
    });
    if (row === undefined) throw new Error('no row');
    expect(row.secrets).not.toContain('secret-one');
    expect(
      JSON.parse(
        decryptBound(
          row.secrets,
          KEY,
          oauthApplicationContext('slack', row.id),
        ),
      ),
    ).toEqual({ clientId: 'client-one', clientSecret: 'secret-one' });
    expect(() =>
      decryptBound(row.secrets, KEY, oauthApplicationContext('linear', row.id)),
    ).toThrow();
    expect(
      await db
        .select({
          operation: securityEvents.operation,
          targetId: securityEvents.targetId,
          actorUserId: securityEvents.actorUserId,
        })
        .from(securityEvents),
    ).toEqual([
      { operation: OAUTH_APPLICATION_SAVED, targetId: row.id, actorUserId },
    ]);
  });

  it('reports only safe metadata when read', async () => {
    await save(change());
    const summary = await current();
    expect(summary).toEqual({
      provider: 'slack',
      applicationId: (await rows())[0]?.id,
      revision: 1,
      enabled: true,
      credentialError: false,
      status: 'saved',
    });
    expect(JSON.stringify(summary)).not.toContain('client-one');
  });

  it('needs both fields for a new app', async () => {
    expect(await save(change({ clientSecret: null }))).toBe('incomplete');
    expect(await rows()).toEqual([]);
  });

  it('keeps the generation and bumps the revision when only the secret changes', async () => {
    await save(change());
    const before = await current();
    expect(
      await save(
        change({
          applicationId: before.applicationId,
          revision: before.revision,
          clientId: null,
          clientSecret: 'secret-two',
        }),
      ),
    ).toBe('ok');
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ generation: 1, revision: 2 });
  });

  it('asks before a new client id, then starts a new generation and keeps the old one', async () => {
    await save(change());
    const before = await current();
    const replacement = change({
      applicationId: before.applicationId,
      revision: before.revision,
      clientId: 'client-two',
      clientSecret: 'secret-two',
    });
    expect(await save(replacement)).toBe('confirm');
    expect(await rows()).toHaveLength(1);
    expect(await save(replacement, { acknowledged: true })).toBe('ok');
    const all = await rows();
    expect(
      all.map(({ generation, isCurrent, enabled }) => ({
        generation,
        isCurrent,
        enabled,
      })),
    ).toEqual([
      { generation: 1, isCurrent: false, enabled: true },
      { generation: 2, isCurrent: true, enabled: true },
    ]);
  });

  it('needs a new secret with a new client id', async () => {
    await save(change());
    const before = await current();
    expect(
      await save(
        change({
          applicationId: before.applicationId,
          revision: before.revision,
          clientId: 'client-two',
          clientSecret: null,
        }),
        { acknowledged: true },
      ),
    ).toBe('incomplete');
  });

  it('refuses a stale revision or a stale app', async () => {
    await save(change());
    const before = await current();
    expect(
      await save(change({ applicationId: before.applicationId, revision: 9 })),
    ).toBe('conflict');
    expect(await save(change())).toBe('conflict');
  });

  it('writes nothing when the password check fails inside the transaction', async () => {
    expect(
      await save(change(), { authorize: () => Promise.resolve(false) }),
    ).toBe('password');
    expect(await rows()).toEqual([]);
    expect(await db.select().from(securityEvents)).toEqual([]);
  });

  it('refuses without an encryption key, and reads as locked', async () => {
    await save(change());
    const keyless = testEnv();
    expect(
      await saveOAuthApplication(db, keyless, change(), {
        acknowledged: false,
        actorUserId,
        now: AT,
        authorize: allow,
      }),
    ).toBe('no-key');
    const [slack] = await readOAuthApplications(db, keyless);
    expect(slack?.status).toBe('locked');
  });

  it('reads an app sealed for another context as invalid and needs it entered again', async () => {
    await save(change());
    const before = await current();
    await db
      .update(oauthApplications)
      .set({
        secrets: encryptBound(
          JSON.stringify({ clientId: 'x', clientSecret: 'y' }),
          KEY,
          oauthApplicationContext('linear', before.applicationId ?? ''),
        ),
      })
      .where(eq(oauthApplications.provider, 'slack'));
    expect((await current()).status).toBe('invalid');
    expect(
      await save(
        change({
          applicationId: before.applicationId,
          revision: before.revision,
          clientId: null,
          clientSecret: 'secret-two',
        }),
      ),
    ).toBe('unreadable');
  });

  it('reads an app carrying another same-provider app id seal as invalid, while that app still opens under its own id', async () => {
    await save(change());
    const first = await current();
    await save(
      change({
        applicationId: first.applicationId,
        revision: first.revision,
        clientId: 'client-two',
        clientSecret: 'secret-two',
      }),
      { acknowledged: true },
    );
    const [older, newer] = await rows();
    if (older === undefined || newer === undefined) throw new Error('setup');
    await db
      .update(oauthApplications)
      .set({ secrets: older.secrets })
      .where(eq(oauthApplications.id, newer.id));
    const latest = await current();
    expect(latest.applicationId).toBe(newer.id);
    expect(latest.status).toBe('invalid');
    expect(
      await save(
        change({
          applicationId: latest.applicationId,
          revision: latest.revision,
          clientId: null,
          clientSecret: 'secret-three',
        }),
      ),
    ).toBe('unreadable');
    const [kept] = await db
      .select({ secrets: oauthApplications.secrets })
      .from(oauthApplications)
      .where(eq(oauthApplications.id, newer.id));
    expect(kept?.secrets).toBe(older.secrets);
    expect(
      decryptBound(
        older.secrets,
        KEY,
        oauthApplicationContext('slack', older.id),
      ),
    ).toContain('client-one');
  });
});

describe('credential error marker', () => {
  async function flagged() {
    await save(change());
    const before = await current();
    await db
      .update(oauthApplications)
      .set({ credentialErrorRevision: 1, credentialErrorAt: AT })
      .where(eq(oauthApplications.provider, 'slack'));
    return before;
  }
  const next = (before: { applicationId: string | null }, revision: number) =>
    change({
      applicationId: before.applicationId,
      revision,
      clientId: null,
      clientSecret: null,
    });

  it('reads as a credential error only while it matches the revision', async () => {
    await flagged();
    expect(await current()).toMatchObject({
      status: 'saved',
      credentialError: true,
    });
  });

  it('survives an enabled toggle, which is not a repair', async () => {
    const before = await flagged();
    expect(await save({ ...next(before, 1), enabled: false })).toBe('ok');
    expect(await current()).toMatchObject({
      revision: 2,
      enabled: false,
      credentialError: true,
    });
    expect((await rows())[0]).toMatchObject({
      credentialErrorRevision: 2,
      credentialErrorAt: AT,
    });
  });

  it('clears when the secret is entered again', async () => {
    const before = await flagged();
    expect(await save({ ...next(before, 1), clientSecret: 'secret-two' })).toBe(
      'ok',
    );
    expect((await current()).credentialError).toBe(false);
    expect((await rows())[0]).toMatchObject({
      credentialErrorRevision: null,
      credentialErrorAt: null,
    });
  });

  it('starts clear on a new generation', async () => {
    const before = await flagged();
    expect(
      await save(
        {
          ...next(before, 1),
          clientId: 'client-two',
          clientSecret: 'secret-two',
        },
        { acknowledged: true },
      ),
    ).toBe('ok');
    expect((await current()).credentialError).toBe(false);
  });

  it('refuses a half-set marker or one ahead of the revision', async () => {
    await save(change());
    for (const set of [
      { credentialErrorRevision: 1 },
      { credentialErrorAt: AT },
      { credentialErrorRevision: 2, credentialErrorAt: AT },
    ])
      await expect(
        db
          .update(oauthApplications)
          .set(set)
          .where(eq(oauthApplications.provider, 'slack'))
          .returning(),
        JSON.stringify(set),
      ).rejects.toThrow();
  });
});
