import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createPolicyFetch } from '../src/network/createPolicyFetch.ts';
import { openSmtpSocket } from '../src/network/openSmtpSocket.ts';
import { OutboundRefusedError } from '../src/network/outboundRefusedError.ts';
import { refusedBeforeDispatch } from '../src/network/refusedBeforeDispatch.ts';
import type { OutboundScope, ResolvedAddress } from '../src/types.ts';

const LOOPBACK = '127.0.0.1';
const METADATA = '169.254.169.254';
const IPV4 = 4;
const FOUND = 302;
const SERVER_ERROR = 500;
const SMTP_PORT = 587;
const listening = z.object({ port: z.number() });
const served = { count: 0, port: 0 };
let server: Server;

beforeAll(async () => {
  server = createServer((request, response) => {
    served.count += 1;
    response.writeHead(FOUND, { location: '/next' }).end();
  });
  await new Promise<void>((done) => server.listen(0, LOOPBACK, done));
  served.port = listening.parse(server.address()).port;
});

afterAll(async () => {
  await new Promise((done) => server.close(done));
});

function workspace(): OutboundScope {
  return { kind: 'workspace', workspaceId: randomUUID() };
}

function metadataAnswer(): Promise<ResolvedAddress[]> {
  return Promise.resolve([{ address: METADATA, family: IPV4 }]);
}

function excepting(scope: OutboundScope) {
  return createPolicyFetch({
    scope,
    loadPolicy: () =>
      Promise.resolve({
        generation: 1,
        exceptions: [
          {
            scope,
            scheme: 'http',
            host: LOOPBACK,
            port: served.port,
            address: LOOPBACK,
          },
        ],
      }),
    resolve: metadataAnswer,
  });
}

async function refusal(pending: Promise<unknown>): Promise<unknown> {
  const error: unknown = await pending.catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(OutboundRefusedError);
  return error;
}

describe('refusedBeforeDispatch', () => {
  const unsent = () => new OutboundRefusedError('address', 'denied', false);

  it('frees a refusal proven unsent, directly or through a fetch wrapper', () => {
    expect(refusedBeforeDispatch(unsent())).toBe(true);
    expect(
      refusedBeforeDispatch(new TypeError('fetch failed', { cause: unsent() })),
    ).toBe(true);
  });

  it('keeps a refusal whose request may have been sent', () => {
    expect(
      refusedBeforeDispatch(new OutboundRefusedError('address', 'denied')),
    ).toBe(false);
  });

  it('lets an outer sent marker veto an inner unsent one', () => {
    expect(
      refusedBeforeDispatch(
        new Error('wrapper', {
          cause: new OutboundRefusedError('address', 'denied', true, {
            cause: unsent(),
          }),
        }),
      ),
    ).toBe(false);
  });

  it('never frees an error that carries a response', () => {
    expect(
      refusedBeforeDispatch(
        Object.assign(new Error('http'), {
          status: SERVER_ERROR,
          cause: unsent(),
        }),
      ),
    ).toBe(false);
    expect(
      refusedBeforeDispatch(
        Object.assign(new Error('http'), {
          response: new Response(null, { status: SERVER_ERROR }),
          cause: unsent(),
        }),
      ),
    ).toBe(false);
  });

  it('keeps anything it does not recognise', () => {
    expect(refusedBeforeDispatch(new Error('socket hang up'))).toBe(false);
    expect(refusedBeforeDispatch('denied')).toBe(false);
    expect(refusedBeforeDispatch(null)).toBe(false);
  });
});

describe('createPolicyFetch refusal provenance', () => {
  it('marks refusals made before the first request as unsent', async () => {
    const before = served.count;
    const scope = workspace();
    const cases = [
      createPolicyFetch({
        scope,
        loadPolicy: () => Promise.reject(new Error('database unavailable')),
      })(`http://${LOOPBACK}:${String(served.port)}/`),
      createPolicyFetch({
        scope,
        loadPolicy: () => Promise.resolve({ generation: 'one' }),
      })(`http://${LOOPBACK}:${String(served.port)}/`),
      excepting(workspace())(`http://${METADATA}/latest/meta-data/`),
      excepting(workspace())(`http://plain.test:${String(served.port)}/`),
      excepting(workspace())('https://vendor.test/'),
    ];
    for (const pending of cases)
      expect(refusedBeforeDispatch(await refusal(pending))).toBe(true);
    expect(served.count).toBe(before);
  });

  it('marks a latched client as unsent once the policy generation moves', async () => {
    const scope = workspace();
    const state = { generation: 1 };
    const send = createPolicyFetch({
      scope,
      purpose: 'public-read',
      loadPolicy: () =>
        Promise.resolve({ generation: state.generation, exceptions: [] }),
      resolve: metadataAnswer,
    });
    await refusal(send('https://first.test/'));
    state.generation = 2;
    const changed = await refusal(send('https://second.test/'));
    expect(changed).toMatchObject({ reason: 'the network policy changed' });
    expect(refusedBeforeDispatch(changed)).toBe(true);
  });

  it('marks a redirect refused after a response as sent', async () => {
    const before = served.count;
    const error = await refusal(
      excepting(workspace())(`http://${LOOPBACK}:${String(served.port)}/`),
    );
    expect(served.count).toBe(before + 1);
    expect(error).toMatchObject({ dispatched: true });
    expect(refusedBeforeDispatch(error)).toBe(false);
  });

  it('keeps provenance apart for two concurrent requests on one client', async () => {
    const send = excepting(workspace());
    const [unsent, sent] = await Promise.all([
      refusal(send(`http://${METADATA}/`)),
      refusal(send(`http://${LOOPBACK}:${String(served.port)}/`)),
    ]);
    expect(refusedBeforeDispatch(unsent)).toBe(true);
    expect(refusedBeforeDispatch(sent)).toBe(false);
  });
});

describe('openSmtpSocket refusal provenance', () => {
  function open(overrides: {
    loadPolicy?: () => Promise<unknown>;
    signal?: AbortSignal;
  }) {
    return openSmtpSocket({
      scope: workspace(),
      loadPolicy:
        overrides.loadPolicy ??
        (() => Promise.resolve({ generation: 1, exceptions: [] })),
      host: 'mail.test',
      port: SMTP_PORT,
      signal: overrides.signal ?? new AbortController().signal,
      resolve: metadataAnswer,
    });
  }

  it('marks policy, answer and early cancellation refusals as unsent, keeping their kind', async () => {
    const cases = [
      { pending: open({}), kind: 'address' },
      {
        pending: open({ loadPolicy: () => Promise.reject(new Error('down')) }),
        kind: 'policy',
      },
      { pending: open({ signal: AbortSignal.abort() }), kind: 'cancelled' },
    ];
    for (const { pending, kind } of cases) {
      const error = await refusal(pending);
      expect(error).toMatchObject({ kind });
      expect(refusedBeforeDispatch(error)).toBe(true);
    }
  });
});
