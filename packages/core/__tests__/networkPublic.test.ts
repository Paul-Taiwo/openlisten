import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { createServer as createTlsServer } from 'node:https';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type * as Constants from '../src/constants.ts';
import type * as Classifier from '../src/network/classifyAddress.ts';
import { createPolicyFetch } from '../src/network/createPolicyFetch.ts';
import type {
  OutboundException,
  PolicySnapshot,
  OutboundPurpose,
  OutboundResolver,
  OutboundScope,
  ResolvedAddress,
} from '../src/types.ts';

const { ports, bounds } = vi.hoisted(() => ({
  ports: { http: [80], https: [443], smtp: [25, 465, 587] },
  bounds: { dispatchers: 2 },
}));

vi.mock('../src/constants.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Constants>()),
  DEFAULT_OUTBOUND_PORTS: ports,
  OUTBOUND_MAX_DISPATCHERS: bounds.dispatchers,
}));

vi.mock('../src/network/classifyAddress.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Classifier>();
  return {
    classifyAddress: (address: string) =>
      address === '127.0.0.1' ? 'public' : actual.classifyAddress(address),
  };
});

const LOOPBACK = '127.0.0.1';
const IPV4 = 4;
const OK = 200;
const FOUND = 302;
const STREAM_CHUNKS = 64;
const STREAM_CHUNK_BYTES = 1024;
const SETTLE_MS = 50;
const STREAM_CHUNK = 'x'.repeat(STREAM_CHUNK_BYTES);
const CERT = readFileSync(
  new URL('./fixtures/network-test-cert.pem', import.meta.url),
  'utf8',
);
const KEY = readFileSync(
  new URL('./fixtures/network-test-key.pem', import.meta.url),
  'utf8',
);
const answers = new Map<string, ResolvedAddress[]>([
  ['public.test', [{ address: LOOPBACK, family: IPV4 }]],
  ['second.test', [{ address: LOOPBACK, family: IPV4 }]],
  ['pinned.test', [{ address: LOOPBACK, family: IPV4 }]],
  ['excepted.test', [{ address: LOOPBACK, family: IPV4 }]],
]);
const resolve: OutboundResolver = (host) =>
  Promise.resolve(answers.get(host) ?? []);
const listening = z.object({ port: z.number() });
const counts = { opened: 0, closed: 0, requests: 0 };
const received: {
  host: string;
  path: string;
  authorization: string | undefined;
  apiKey: string | string[] | undefined;
  agent: string | undefined;
}[] = [];
let httpServer: Server;
let tlsServer: Server;
let httpPort: number;
let tlsPort: number;
let generation = 0;

function handler(request: IncomingMessage, response: ServerResponse) {
  counts.requests += 1;
  received.push({
    host: request.headers.host ?? '',
    path: request.url ?? '',
    authorization: request.headers.authorization,
    apiKey: request.headers['x-api-key'],
    agent: request.headers['user-agent'],
  });
  const http = `http://public.test:${String(httpPort)}`;
  const redirects: Record<string, string> = {
    '/same-origin': '/',
    '/cross-origin': `http://second.test:${String(httpPort)}/`,
    '/to-metadata': 'http://169.254.169.254/latest/meta-data/',
    '/loop': '/loop',
    '/downgrade': `${http}/`,
    '/tls-cross-origin': `https://second.test:${String(tlsPort)}/`,
  };
  const location = redirects[request.url ?? ''];
  if (location !== undefined) {
    response.writeHead(FOUND, { location });
    response.end();
    return;
  }
  response.writeHead(OK);
  if (request.url === '/stream')
    for (let chunk = 0; chunk < STREAM_CHUNKS; chunk += 1)
      response.write(STREAM_CHUNK);
  response.end(request.url === '/stream' ? '' : 'ok');
}

function workspace(): OutboundScope {
  return { kind: 'workspace', workspaceId: randomUUID() };
}

function policy(
  scope: OutboundScope,
  purpose: OutboundPurpose,
  exceptions: OutboundException[] = [],
) {
  generation += 1;
  const snapshot = { generation, exceptions };
  return createPolicyFetch({
    scope,
    loadPolicy: () => Promise.resolve(snapshot),
    resolve,
    ca: CERT,
    purpose,
  });
}

function track(server: Server) {
  server.on('connection', (socket) => {
    counts.opened += 1;
    socket.on('close', () => {
      counts.closed += 1;
    });
  });
}

async function settled() {
  await new Promise((done) => setTimeout(done, SETTLE_MS));
}

beforeAll(async () => {
  httpServer = createServer(handler);
  tlsServer = createTlsServer({ cert: CERT, key: KEY }, handler);
  track(httpServer);
  track(tlsServer);
  await new Promise<void>((done) => httpServer.listen(0, LOOPBACK, done));
  await new Promise<void>((done) => tlsServer.listen(0, LOOPBACK, done));
  httpPort = listening.parse(httpServer.address()).port;
  tlsPort = listening.parse(tlsServer.address()).port;
  ports.http.push(httpPort);
  ports.https.push(tlsPort);
});

afterAll(async () => {
  httpServer.closeAllConnections();
  tlsServer.closeAllConnections();
  await new Promise((done) => httpServer.close(done));
  await new Promise((done) => tlsServer.close(done));
});

describe('public destinations through the real policy, pool and redirect code', () => {
  it('reuses a pooled connection within a scope and never across scopes', async () => {
    const scope = workspace();
    const send = policy(scope, 'public-read');
    const url = `http://public.test:${String(httpPort)}/`;
    const before = counts.opened;
    expect(await (await send(url)).text()).toBe('ok');
    await settled();
    expect(await (await send(url)).text()).toBe('ok');
    expect(counts.opened - before).toBe(1);
    expect(await (await policy(workspace(), 'public-read')(url)).text()).toBe(
      'ok',
    );
    expect(counts.opened - before).toBe(2);
  });

  it('latches an older client refused once the authority moves on, while a fresh client succeeds', async () => {
    const scope = workspace();
    const url = `http://public.test:${String(httpPort)}/`;
    const state = { snapshot: { generation: 1, exceptions: [] } };
    const client = () =>
      createPolicyFetch({
        scope,
        purpose: 'public-read',
        loadPolicy: () => Promise.resolve(state.snapshot),
        resolve,
        ca: CERT,
      });
    const older = client();
    expect((await older(url)).status).toBe(OK);
    state.snapshot = { generation: 2, exceptions: [] };
    await expect(older(url)).rejects.toThrow('the network policy changed');
    expect((await client()(url)).status).toBe(OK);
    state.snapshot = { generation: 1, exceptions: [] };
    await expect(older(url)).rejects.toThrow('the network policy changed');
  });

  it('refuses a request whose older policy load finishes after another request latched the client', async () => {
    const scope = workspace();
    const url = `http://public.test:${String(httpPort)}/`;
    const loads: ((snapshot: PolicySnapshot) => void)[] = [];
    const calls = { made: 0 };
    const send = createPolicyFetch({
      scope,
      purpose: 'public-read',
      loadPolicy: () => {
        calls.made += 1;
        return calls.made === 1
          ? Promise.resolve({ generation: 1, exceptions: [] })
          : new Promise<PolicySnapshot>((done) => {
              loads.push(done);
            });
      },
      resolve,
      ca: CERT,
    });
    expect((await send(url)).status).toBe(OK);
    const older = send(url);
    const newer = send(url);
    await settled();
    const before = counts.requests;
    const [resolveOlder, resolveNewer] = loads;
    if (resolveOlder === undefined || resolveNewer === undefined)
      throw new Error('loads not pending');
    resolveNewer({ generation: 2, exceptions: [] });
    await expect(newer).rejects.toThrow('the network policy changed');
    resolveOlder({
      generation: 1,
      exceptions: [
        {
          scope,
          scheme: 'http',
          host: 'public.test',
          port: httpPort,
          address: LOOPBACK,
        },
      ],
    });
    await expect(older).rejects.toThrow('the network policy changed');
    expect(counts.requests).toBe(before);
  });

  it('admits concurrent requests whose loads return the current generation', async () => {
    const scope = workspace();
    const url = `http://public.test:${String(httpPort)}/`;
    const snapshot = { generation: 1, exceptions: [] };
    const send = createPolicyFetch({
      scope,
      purpose: 'public-read',
      loadPolicy: () => Promise.resolve(snapshot),
      resolve,
      ca: CERT,
    });
    const responses = await Promise.all([send(url), send(url), send(url)]);
    expect(responses.map((response) => response.status)).toEqual([OK, OK, OK]);
  });

  it('forwards only safe headers when a public read redirects to another origin', async () => {
    const send = policy(workspace(), 'public-read');
    const headers = {
      authorization: 'Bearer invented-token',
      'x-api-key': 'invented-key',
      'user-agent': 'openlisten-test',
    };
    received.length = 0;
    await send(`http://public.test:${String(httpPort)}/cross-origin`, {
      headers,
    });
    const crossed = received.find((entry) =>
      entry.host.startsWith('second.test'),
    );
    expect(crossed).toMatchObject({
      authorization: undefined,
      apiKey: undefined,
      agent: 'openlisten-test',
    });
    received.length = 0;
    await send(`http://public.test:${String(httpPort)}/same-origin`, {
      headers,
    });
    const stayed = received.find((entry) => entry.path === '/');
    expect(stayed).toMatchObject({
      authorization: 'Bearer invented-token',
      apiKey: 'invented-key',
    });
  });

  it('loads the policy afresh for every redirect hop', async () => {
    const counter = { loads: 0 };
    const snapshot = { generation: 1, exceptions: [] };
    const send = createPolicyFetch({
      scope: workspace(),
      purpose: 'public-read',
      loadPolicy: () => {
        counter.loads += 1;
        return Promise.resolve(snapshot);
      },
      resolve,
      ca: CERT,
    });
    await (await send(`http://public.test:${String(httpPort)}/`)).text();
    const before = counter.loads;
    await (
      await send(`http://public.test:${String(httpPort)}/cross-origin`)
    ).text();
    expect(counter.loads - before).toBe(2);
  });

  it('follows permitted public read redirects, same and cross origin', async () => {
    const send = policy(workspace(), 'public-read');
    const base = `http://public.test:${String(httpPort)}`;
    expect(await (await send(`${base}/same-origin`)).text()).toBe('ok');
    expect(await (await send(`${base}/cross-origin`)).text()).toBe('ok');
  });

  it('refuses a public redirect to the metadata address at the address check', async () => {
    const send = policy(workspace(), 'public-read');
    const url = `http://public.test:${String(httpPort)}/to-metadata`;
    expect((await send(url, { redirect: 'manual' })).status).toBe(FOUND);
    await expect(send(url)).rejects.toThrow(
      'address 169.254.169.254 is never allowed',
    );
  });

  it('stops a redirect chain at the hop limit', async () => {
    const send = policy(workspace(), 'public-read');
    await expect(
      send(`http://public.test:${String(httpPort)}/loop`),
    ).rejects.toThrow('too many redirects');
  });

  it('refuses a public https redirect that downgrades to http', async () => {
    const send = policy(workspace(), 'public-read');
    const tls = `https://pinned.test:${String(tlsPort)}`;
    expect(await (await send(`${tls}/`)).text()).toBe('ok');
    await expect(send(`${tls}/downgrade`)).rejects.toThrow(
      'redirect would downgrade to plain http',
    );
  });

  it('refuses every redirect for a credentialed request, same origin included', async () => {
    const tls = `https://pinned.test:${String(tlsPort)}`;
    const headers = { authorization: 'Bearer invented' };
    expect(
      (await policy(workspace(), 'credentialed')(`${tls}/`, { headers }))
        .status,
    ).toBe(OK);
    await expect(
      policy(workspace(), 'credentialed')(`${tls}/same-origin`, { headers }),
    ).rejects.toThrow('redirects are not followed for this request');
    await expect(
      policy(workspace(), 'credentialed')(`${tls}/tls-cross-origin`, {
        headers: { 'x-api-key': 'invented' },
      }),
    ).rejects.toThrow('redirects are not followed for this request');
    expect(
      (await policy(workspace(), 'public-read')(`${tls}/same-origin`)).status,
    ).toBe(OK);
  });

  it('never follows a redirect for a method that is not a read', async () => {
    const send = policy(workspace(), 'public-read');
    const url = `http://public.test:${String(httpPort)}/same-origin`;
    await expect(send(url, { method: 'DELETE' })).rejects.toThrow(
      'only reads follow redirects',
    );
    expect((await send(url, { method: 'HEAD' })).status).toBe(OK);
  });

  it('refuses a delivery redirect but still delivers over public plain http', async () => {
    const send = policy(workspace(), 'delivery');
    const base = `http://public.test:${String(httpPort)}`;
    expect(
      (await send(`${base}/`, { method: 'POST', body: 'payload' })).status,
    ).toBe(OK);
    await expect(send(`${base}/same-origin`)).rejects.toThrow(
      'redirects are not followed for this request',
    );
  });
});

describe('resource bounds', () => {
  it('recreates an evicted pool for a client whose policy is still current', async () => {
    const url = `http://public.test:${String(httpPort)}/`;
    const kept = policy(workspace(), 'public-read');
    await (await kept(url)).text();
    const closedBefore = counts.closed;
    for (const send of Array.from({ length: bounds.dispatchers }, () =>
      policy(workspace(), 'public-read'),
    ))
      await (await send(url)).text();
    await settled();
    expect(counts.closed - closedBefore).toBeGreaterThanOrEqual(1);
    expect(await (await kept(url)).text()).toBe('ok');
  });

  it('closes the least recently used pool when the dispatcher bound is reached', async () => {
    const url = `http://public.test:${String(httpPort)}/`;
    const clients = Array.from({ length: bounds.dispatchers + 1 }, () =>
      policy(workspace(), 'public-read'),
    );
    const closedBefore = counts.closed;
    for (const send of clients) await (await send(url)).text();
    await settled();
    expect(counts.closed - closedBefore).toBeGreaterThanOrEqual(1);
  });

  it('streams a full exception response after the exception agent starts closing', async () => {
    const scope = workspace();
    const send = policy(scope, 'public-read', [
      {
        scope,
        scheme: 'http',
        host: 'excepted.test',
        port: httpPort,
        address: LOOPBACK,
      },
    ]);
    const body = await (
      await send(`http://excepted.test:${String(httpPort)}/stream`)
    ).text();
    expect(body.length).toBe(STREAM_CHUNKS * STREAM_CHUNK.length);
  });
});
