import { createServer } from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_WORKSPACE_ID, OUTBOUND_PURPOSES } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { OutboundRefusedError } from '../src/network/outboundRefusedError.ts';
import { refusalOutcome } from '../src/network/refusalOutcome.ts';
import { workspaceFetch } from '../src/network/workspaceFetch.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';

const server = createServer();
const hits = { count: 0 };
server.on('connection', (socket) => {
  hits.count += 1;
  socket.destroy();
});
let port = 0;
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string')
    throw new Error('no port');
  ({ port } = address);
});

beforeEach(() => {
  hits.count = 0;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.$client.end();
  await database.drop();
});

describe('workspaceFetch', () => {
  it.each(OUTBOUND_PURPOSES)(
    'refuses a loopback destination for %s work without connecting',
    async (purpose) => {
      const fetch = workspaceFetch(db, DEFAULT_WORKSPACE_ID, purpose);
      const kind = purpose === 'provider-oauth' ? 'insecure' : 'address';
      await expect(
        fetch(`https://localhost:${String(port)}/`),
      ).rejects.toMatchObject({ kind });
      await expect(
        fetch(`http://127.0.0.1:${String(port)}/`),
      ).rejects.toMatchObject({ kind });
      expect(hits.count).toBe(0);
    },
  );

  it('never sends credentialed work over plain http', async () => {
    await expect(
      workspaceFetch(
        db,
        DEFAULT_WORKSPACE_ID,
        'credentialed',
      )('http://example.com/'),
    ).rejects.toThrow('credentials are never sent over plain http');
  });

  it('refuses every request for a workspace that does not exist', async () => {
    await expect(
      workspaceFetch(
        db,
        '00000000-0000-4000-8000-0000000000ff',
        'public-read',
      )('https://example.com/'),
    ).rejects.toMatchObject({ kind: 'policy', dispatched: false });
  });
});

describe('refusalOutcome', () => {
  it('finds the refusal kind however deeply an SDK wrapped it', () => {
    const refusal = new OutboundRefusedError('redirect', 'not followed');
    expect(refusalOutcome(refusal)).toBe('refused-redirect');
    expect(
      refusalOutcome(
        new Error('connection', {
          cause: new TypeError('x', { cause: refusal }),
        }),
      ),
    ).toBe('refused-redirect');
    expect(refusalOutcome(new Error('timeout'))).toBeNull();
    expect(refusalOutcome('refused')).toBeNull();
  });
});
