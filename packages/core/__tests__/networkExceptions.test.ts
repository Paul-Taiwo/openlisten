import { randomUUID } from 'node:crypto';
import dns from 'node:dns';
import { createServer, type Server } from 'node:http';
import net from 'node:net';

import { eq, sql } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { z } from 'zod';

import { SETTINGS_ROW_ID } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  adminState,
  networkExceptions,
  securityEvents,
  users,
  workspaces,
} from '../src/db/schema.ts';
import { approveNetworkException } from '../src/network/approveNetworkException.ts';
import { loadNetworkPolicy } from '../src/network/loadNetworkPolicy.ts';
import { openSmtpSocket } from '../src/network/openSmtpSocket.ts';
import { refusalOutcome } from '../src/network/refusalOutcome.ts';
import { removeNetworkException } from '../src/network/removeNetworkException.ts';
import { workspaceFetch } from '../src/network/workspaceFetch.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type { OutboundPurpose, OutboundScope } from '../src/types.ts';

const LOOPBACK = '127.0.0.1';
const PUBLIC = '8.8.8.8';
const PUBLIC_PORT = 8080;
const SMTP_PORT = 2525;
const CONCURRENT_APPROVALS = 8;
const IPV4 = 4;
const now = new Date('2026-10-16T09:00:00Z');
const listening = z.object({ port: z.number() });

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let superAdminId = '';
let server: Server;
let port = 0;
const hits = { count: 0 };

async function newWorkspace(): Promise<string> {
  const [row] = await db
    .insert(workspaces)
    .values({ name: `Workspace ${randomUUID()}` })
    .returning({ id: workspaces.id });
  if (row === undefined) throw new Error('no workspace');
  return row.id;
}

function workspaceScope(workspaceId: string): OutboundScope {
  return { kind: 'workspace', workspaceId };
}

async function lockWaiters(): Promise<number> {
  const rows = await db.execute(
    sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
  );
  return (
    z.array(z.object({ waiting: z.number() })).parse([...rows])[0]?.waiting ?? 0
  );
}

async function revisionOf(scope: OutboundScope): Promise<number> {
  const snapshot = z
    .object({ generation: z.number() })
    .parse(await loadNetworkPolicy(db, scope));
  return snapshot.generation;
}

const asSuperAdmin = () => Promise.resolve(superAdminId);
const noProof = () => Promise.resolve(null);

function loopbackApproval(scope: OutboundScope, revision: number) {
  return {
    scope,
    revision,
    scheme: 'http',
    host: LOOPBACK,
    port,
    address: LOOPBACK,
    label: 'Ollama',
  };
}

async function approve(scope: OutboundScope, input: object = {}) {
  const outcome = await approveNetworkException(
    db,
    { ...loopbackApproval(scope, await revisionOf(scope)), ...input },
    now,
    asSuperAdmin,
  );
  if (outcome.status !== 'ok' && outcome.status !== 'unchanged')
    throw new Error(outcome.status);
  return outcome.id;
}

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  const [user] = await db
    .insert(users)
    .values({
      email: 'super-admin@invented.example',
      passwordHash: 'invented-hash',
      superAdmin: true,
      passwordChangedAt: now,
    })
    .returning({ id: users.id });
  if (user === undefined) throw new Error('no user');
  superAdminId = user.id;
  await db.insert(adminState).values({ id: SETTINGS_ROW_ID });
  server = createServer((request, response) => {
    hits.count += 1;
    response.end('ok');
  });
  await new Promise<void>((done) => server.listen(0, LOOPBACK, done));
  ({ port } = listening.parse(server.address()));
});

afterEach(() => {
  hits.count = 0;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await new Promise((done) => server.close(done));
  await db.$client.end();
  await database.drop();
});

describe('loadNetworkPolicy', () => {
  it('reads a fresh workspace as generation 0 with no exceptions', async () => {
    const workspaceId = await newWorkspace();
    expect(await loadNetworkPolicy(db, workspaceScope(workspaceId))).toEqual({
      generation: 0,
      exceptions: [],
    });
  });

  it('keeps the raised generation after the last exception is removed', async () => {
    const scope = workspaceScope(await newWorkspace());
    const id = await approve(scope);
    expect(await loadNetworkPolicy(db, scope)).toEqual({
      generation: 1,
      exceptions: [
        { scope, scheme: 'http', host: LOOPBACK, port, address: LOOPBACK },
      ],
    });
    expect(
      await removeNetworkException(
        db,
        { scope, revision: 1, id },
        now,
        asSuperAdmin,
      ),
    ).toEqual({ status: 'ok', id });
    expect(await loadNetworkPolicy(db, scope)).toEqual({
      generation: 2,
      exceptions: [],
    });
  });

  it('refuses a missing or suspended workspace and a missing admin state', async () => {
    await expect(
      loadNetworkPolicy(db, workspaceScope(randomUUID())),
    ).rejects.toThrow('missing');
    const suspended = await newWorkspace();
    await db
      .update(workspaces)
      .set({ status: 'suspended' })
      .where(eq(workspaces.id, suspended));
    await expect(
      loadNetworkPolicy(db, workspaceScope(suspended)),
    ).rejects.toThrow('suspended');
    await db.delete(adminState).where(eq(adminState.id, SETTINGS_ROW_ID));
    await expect(loadNetworkPolicy(db, { kind: 'admin' })).rejects.toThrow(
      'missing',
    );
    await db.insert(adminState).values({ id: SETTINGS_ROW_ID });
  });

  it('never mixes workspace, other workspace and admin rows', async () => {
    const own = workspaceScope(await newWorkspace());
    const other = workspaceScope(await newWorkspace());
    await approve(other);
    await approve({ kind: 'admin' });
    expect(await loadNetworkPolicy(db, own)).toEqual({
      generation: 0,
      exceptions: [],
    });
    expect(await loadNetworkPolicy(db, { kind: 'admin' })).toMatchObject({
      exceptions: [{ scope: { kind: 'admin' } }],
    });
  });

  it('reads revision and rows from one snapshot while approvals commit', async () => {
    const scope = workspaceScope(await newWorkspace());
    const snapshots: unknown[] = [];
    const state = { writing: true };
    const reads = (async () => {
      while (state.writing) snapshots.push(await loadNetworkPolicy(db, scope));
    })();
    for (let index = 0; index < CONCURRENT_APPROVALS; index += 1)
      await approve(scope, {
        port: port + index + 1,
        label: `Port ${String(index)}`,
      });
    state.writing = false;
    await reads;
    const shape = z.object({
      generation: z.number(),
      exceptions: z.array(z.unknown()),
    });
    for (const snapshot of snapshots) {
      const { generation, exceptions } = shape.parse(snapshot);
      expect(exceptions).toHaveLength(generation);
    }
  });

  it('fails closed on a stored row the snapshot schema rejects', async () => {
    const workspaceId = await newWorkspace();
    await db.insert(networkExceptions).values({
      scope: 'workspace',
      workspaceId,
      scheme: 'http',
      host: LOOPBACK,
      port,
      address: LOOPBACK,
      cidr: 'not-a-range',
      label: 'Broken',
    });
    const error: unknown = await workspaceFetch(
      db,
      workspaceId,
      'public-read',
    )(`http://${LOOPBACK}:${String(port)}/`).catch((reason: unknown) => reason);
    expect(refusalOutcome(error)).toBe('refused-policy');
    expect(hits.count).toBe(0);
  });
});

describe('approveNetworkException', () => {
  it('stores the row, raises the revision and audits it in one change', async () => {
    const workspaceId = await newWorkspace();
    const scope = workspaceScope(workspaceId);
    const id = await approve(scope);
    expect(await revisionOf(scope)).toBe(1);
    expect(
      await db
        .select()
        .from(securityEvents)
        .where(eq(securityEvents.targetId, id)),
    ).toMatchObject([
      {
        actorUserId: superAdminId,
        workspaceId,
        operation: 'network-exception.approve',
        result: 'ok',
        targetType: 'network-exception',
      },
    ]);
  });

  it.each([
    ['a stale revision', 1, asSuperAdmin, 'conflict'],
    ['a lost proof', 0, noProof, 'password'],
  ])('writes nothing for %s', async (name, revision, authorize, status) => {
    const workspaceId = await newWorkspace();
    const scope = workspaceScope(workspaceId);
    expect(
      await approveNetworkException(
        db,
        loopbackApproval(scope, revision),
        now,
        authorize,
      ),
    ).toEqual({ status });
    expect(await loadNetworkPolicy(db, scope)).toEqual({
      generation: 0,
      exceptions: [],
    });
    expect(
      await db
        .select()
        .from(securityEvents)
        .where(eq(securityEvents.workspaceId, workspaceId)),
    ).toEqual([]);
  });

  it.each([
    ['a proof that stays valid', true, 'ok'],
    ['a proof revoked during the wait', false, 'password'],
  ])(
    'rechecks %s after waiting for the scope lock',
    async (name, keepProof, status) => {
      const workspaceId = await newWorkspace();
      const scope = workspaceScope(workspaceId);
      const proof = { valid: true };
      const signals = { taken: () => undefined, release: () => undefined };
      const taken = new Promise<undefined>((resolve) => {
        signals.taken = () => {
          resolve(undefined);
        };
      });
      const held = new Promise<undefined>((resolve) => {
        signals.release = () => {
          resolve(undefined);
        };
      });
      const holder = db.transaction(async (tx) => {
        await tx
          .select()
          .from(workspaces)
          .where(eq(workspaces.id, workspaceId))
          .for('update');
        signals.taken();
        await held;
      });
      try {
        await taken;
        const pending = approveNetworkException(
          db,
          loopbackApproval(scope, 0),
          now,
          () => Promise.resolve(proof.valid ? superAdminId : null),
        );
        await expect.poll(lockWaiters).toBeGreaterThan(0);
        proof.valid = keepProof;
        signals.release();
        await holder;
        expect((await pending).status).toBe(status);
        expect(await revisionOf(scope)).toBe(keepProof ? 1 : 0);
      } finally {
        signals.release();
        await holder;
      }
    },
  );

  it('creates no admin state and writes nothing while it is absent', async () => {
    await db.delete(adminState).where(eq(adminState.id, SETTINGS_ROW_ID));
    try {
      const adminScope: OutboundScope = { kind: 'admin' };
      const outcomes = [
        await approveNetworkException(
          db,
          loopbackApproval(adminScope, 0),
          now,
          noProof,
        ),
        await approveNetworkException(
          db,
          loopbackApproval(adminScope, 1),
          now,
          asSuperAdmin,
        ),
        await removeNetworkException(
          db,
          { scope: adminScope, revision: 0, id: randomUUID() },
          now,
          asSuperAdmin,
        ),
      ];
      expect(outcomes).toEqual([
        { status: 'missing' },
        { status: 'missing' },
        { status: 'missing' },
      ]);
      expect(await db.select().from(adminState)).toEqual([]);
      await expect(loadNetworkPolicy(db, adminScope)).rejects.toThrow(
        'missing',
      );
    } finally {
      await db
        .insert(adminState)
        .values({ id: SETTINGS_ROW_ID })
        .onConflictDoNothing();
    }
  });

  it('keeps the revision for a genuine duplicate and never replaces a different one', async () => {
    const scope = workspaceScope(await newWorkspace());
    const id = await approve(scope);
    expect(
      await approveNetworkException(
        db,
        loopbackApproval(scope, 1),
        now,
        asSuperAdmin,
      ),
    ).toEqual({ status: 'unchanged', id });
    expect(
      await approveNetworkException(
        db,
        { ...loopbackApproval(scope, 1), label: 'Renamed' },
        now,
        asSuperAdmin,
      ),
    ).toEqual({ status: 'exists' });
    expect(await revisionOf(scope)).toBe(1);
  });

  it('refuses a suspended or missing workspace', async () => {
    const suspended = await newWorkspace();
    await db
      .update(workspaces)
      .set({ status: 'suspended' })
      .where(eq(workspaces.id, suspended));
    expect(
      await approveNetworkException(
        db,
        loopbackApproval(workspaceScope(suspended), 0),
        now,
        asSuperAdmin,
      ),
    ).toEqual({ status: 'suspended' });
    expect(
      await approveNetworkException(
        db,
        loopbackApproval(workspaceScope(randomUUID()), 0),
        now,
        asSuperAdmin,
      ),
    ).toEqual({ status: 'missing' });
  });

  it.each([
    ['metadata', { host: '169.254.169.254', address: '169.254.169.254' }],
    [
      'a public address on its standard port',
      { scheme: 'https', host: PUBLIC, address: PUBLIC, port: 443 },
    ],
    [
      'a range outside private space',
      { host: 'svc.invented', address: '10.0.0.5', cidr: '8.8.8.0/24' },
    ],
    [
      'a range for a public address',
      { host: PUBLIC, address: PUBLIC, port: PUBLIC_PORT, cidr: '8.8.8.0/24' },
    ],
    ['a path', { host: 'svc.invented/admin', address: '10.0.0.5' }],
    ['user info', { host: 'user@svc.invented', address: '10.0.0.5' }],
    ['a wildcard', { host: '*.invented', address: '10.0.0.5' }],
    ['a zone id', { host: 'fe80::1%en0', address: 'fe80::1' }],
    ['a trailing dot', { host: 'svc.invented.', address: '10.0.0.5' }],
    [
      'a literal host that differs from its address',
      { host: '10.0.0.1', address: '10.0.0.2' },
    ],
    [
      'SMTP on another port without a TLS mode',
      {
        scheme: 'smtp',
        host: 'relay.invented',
        address: '10.0.0.25',
        port: SMTP_PORT,
      },
    ],
    [
      'a TLS mode on a standard SMTP port',
      {
        scheme: 'smtp',
        host: 'relay.invented',
        address: '10.0.0.25',
        port: 587,
        smtpTls: 'starttls',
      },
    ],
    [
      'a malformed workspace id',
      { scope: { kind: 'workspace', workspaceId: 'not-a-uuid' } },
    ],
    [
      'a host that ends in a dot once canonicalized',
      { host: 'svc.invented\u3002', address: '10.0.0.5' },
    ],
    [
      'an IPv4-mapped address',
      { host: '::ffff:10.0.0.1', address: '::ffff:10.0.0.1' },
    ],
  ])('rejects %s', async (name, change) => {
    const scope = workspaceScope(await newWorkspace());
    expect(
      await approveNetworkException(
        db,
        { ...loopbackApproval(scope, 0), ...change },
        now,
        asSuperAdmin,
      ),
    ).toEqual({ status: 'invalid' });
    expect(await revisionOf(scope)).toBe(0);
  });

  it('stores hosts and addresses in the form requests are matched with', async () => {
    const workspaceId = await newWorkspace();
    const scope = workspaceScope(workspaceId);
    await approve(scope, { host: 'BÜCHER.Invented', address: '10.0.0.7' });
    await approve(scope, {
      host: '0:0:0:0:0:0:0:1',
      address: '0:0:0:0:0:0:0:1',
    });
    const rows = await db
      .select({
        host: networkExceptions.host,
        address: networkExceptions.address,
      })
      .from(networkExceptions)
      .where(eq(networkExceptions.workspaceId, workspaceId));
    expect(rows).toEqual(
      expect.arrayContaining([
        { host: 'xn--bcher-kva.invented', address: '10.0.0.7' },
        { host: '::1', address: '::1' },
      ]),
    );
  });

  it('never resolves or connects while approving', async () => {
    const lookups = vi.spyOn(dns, 'lookup');
    const promised = vi.spyOn(dns.promises, 'lookup');
    const sockets = vi.spyOn(net.Socket.prototype, 'connect');
    await approve(workspaceScope(await newWorkspace()), {
      host: 'ollama.invented',
      address: '10.0.0.12',
    });
    expect(lookups).not.toHaveBeenCalled();
    expect(promised).not.toHaveBeenCalled();
    expect(sockets).not.toHaveBeenCalled();
  });
});

describe('removeNetworkException', () => {
  it('refuses another scope’s id and a stale revision without writing', async () => {
    const own = workspaceScope(await newWorkspace());
    const other = workspaceScope(await newWorkspace());
    const foreign = await approve(other);
    expect(
      await removeNetworkException(
        db,
        { scope: own, revision: 0, id: foreign },
        now,
        asSuperAdmin,
      ),
    ).toEqual({ status: 'missing' });
    expect(
      await removeNetworkException(
        db,
        { scope: other, revision: 0, id: foreign },
        now,
        asSuperAdmin,
      ),
    ).toEqual({ status: 'conflict' });
    expect(await revisionOf(own)).toBe(0);
    expect(await revisionOf(other)).toBe(1);
  });

  it('removes from a suspended workspace while its requests stay refused', async () => {
    const workspaceId = await newWorkspace();
    const scope = workspaceScope(workspaceId);
    const id = await approve(scope);
    await db
      .update(workspaces)
      .set({ status: 'suspended' })
      .where(eq(workspaces.id, workspaceId));
    expect(
      await removeNetworkException(
        db,
        { scope, revision: 1, id },
        now,
        asSuperAdmin,
      ),
    ).toEqual({ status: 'ok', id });
    const error: unknown = await workspaceFetch(
      db,
      workspaceId,
      'public-read',
    )('https://example.com/').catch((reason: unknown) => reason);
    expect(refusalOutcome(error)).toBe('refused-policy');
  });
});

describe('exceptions through the production loader', () => {
  const url = () => `http://${LOOPBACK}:${String(port)}/`;

  it('admits an approved loopback service for every purpose, credentials included', async () => {
    const workspaceId = await newWorkspace();
    await approve(workspaceScope(workspaceId));
    const purposes: OutboundPurpose[] = [
      'public-read',
      'delivery',
      'credentialed',
    ];
    for (const purpose of purposes)
      expect(
        (await workspaceFetch(db, workspaceId, purpose)(url())).status,
      ).toBe(200);
    expect(hits.count).toBe(3);
  });

  it('admits a public cleartext exception without credentials, and refuses credentials before sending', async () => {
    const workspaceId = await newWorkspace();
    await approve(workspaceScope(workspaceId), {
      host: PUBLIC,
      address: PUBLIC,
      port: PUBLIC_PORT,
      label: 'Public feed',
    });
    const target = `http://${PUBLIC}:${String(PUBLIC_PORT)}/`;
    const credentialed: unknown = await workspaceFetch(
      db,
      workspaceId,
      'credentialed',
    )(target).catch((reason: unknown) => reason);
    expect(credentialed).toMatchObject({ kind: 'insecure', dispatched: false });
    const uncredentialed: OutboundPurpose[] = ['public-read', 'delivery'];
    for (const purpose of uncredentialed) {
      const admitted: unknown = await workspaceFetch(
        db,
        workspaceId,
        purpose,
      )(target).catch((reason: unknown) => reason);
      expect(refusalOutcome(admitted)).toBeNull();
      expect(admitted).toMatchObject({
        cause: { code: 'EGRESS_REFUSED' },
      });
    }
  });

  it('never applies another workspace’s or the admin exception', async () => {
    const own = await newWorkspace();
    await approve(workspaceScope(await newWorkspace()));
    await approve({ kind: 'admin' });
    const error: unknown = await workspaceFetch(
      db,
      own,
      'public-read',
    )(url()).catch((reason: unknown) => reason);
    expect(refusalOutcome(error)).toBe('refused-address');
    expect(hits.count).toBe(0);
  });

  it('latches a client that saw the exception and refuses a fresh one after removal', async () => {
    const workspaceId = await newWorkspace();
    const scope = workspaceScope(workspaceId);
    const id = await approve(scope);
    const client = workspaceFetch(db, workspaceId, 'public-read');
    expect((await client(url())).status).toBe(200);
    await removeNetworkException(
      db,
      { scope, revision: 1, id },
      now,
      asSuperAdmin,
    );
    await expect(client(url())).rejects.toThrow('the network policy changed');
    const fresh: unknown = await workspaceFetch(
      db,
      workspaceId,
      'public-read',
    )(url()).catch((reason: unknown) => reason);
    expect(refusalOutcome(fresh)).toBe('refused-address');
    expect(hits.count).toBe(1);
  });

  it('opens an SMTP socket on an approved non-default port with its TLS mode', async () => {
    const smtp = net.createServer((socket) => socket.end());
    await new Promise<void>((done) => smtp.listen(0, LOOPBACK, done));
    const smtpPort = listening.parse(smtp.address()).port;
    try {
      const workspaceId = await newWorkspace();
      const scope = workspaceScope(workspaceId);
      await approve(scope, {
        scheme: 'smtp',
        port: smtpPort,
        smtpTls: 'starttls',
        label: 'Relay',
      });
      const opened = await openSmtpSocket({
        scope,
        loadPolicy: () => loadNetworkPolicy(db, scope),
        host: LOOPBACK,
        port: smtpPort,
        signal: new AbortController().signal,
      });
      expect(opened.tls).toBe('starttls');
      opened.socket.destroy();
      await approve(scope, {
        scheme: 'smtp',
        host: 'BÜCHER.Invented',
        port: smtpPort,
        smtpTls: 'implicit',
        label: 'Named relay',
      });
      const resolved: string[] = [];
      const named = await openSmtpSocket({
        scope,
        loadPolicy: () => loadNetworkPolicy(db, scope),
        host: 'bücher.invented',
        port: smtpPort,
        signal: new AbortController().signal,
        resolve: (host) => {
          resolved.push(host);
          return Promise.resolve([{ address: LOOPBACK, family: IPV4 }]);
        },
      });
      expect(resolved).toEqual(['xn--bcher-kva.invented']);
      expect(named.tls).toBe('implicit');
      named.socket.destroy();
    } finally {
      await new Promise((done) => smtp.close(done));
    }
  });
});
