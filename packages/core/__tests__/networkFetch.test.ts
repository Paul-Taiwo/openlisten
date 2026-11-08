import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { gzipSync } from 'node:zlib';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { OUTBOUND_MAX_RESPONSE_BYTES } from '../src/constants.ts';
import { createPolicyFetch } from '../src/network/createPolicyFetch.ts';
import { OutboundRefusedError } from '../src/network/outboundRefusedError.ts';
import { refusalOutcome } from '../src/network/refusalOutcome.ts';
import type {
  OutboundException,
  OutboundPurpose,
  OutboundResolver,
  OutboundScope,
  ResolvedAddress,
} from '../src/types.ts';

const LOOPBACK = '127.0.0.1';
const METADATA = '169.254.169.254';
const IPV4 = 4;
const CHURN = 4;
const OK = 200;
const FOUND = 302;
const CERT = readFileSync(
  new URL('./fixtures/network-test-cert.pem', import.meta.url),
  'utf8',
);
const KEY = readFileSync(
  new URL('./fixtures/network-test-key.pem', import.meta.url),
  'utf8',
);
const answers = new Map<string, ResolvedAddress[]>();
const resolve: OutboundResolver = (host) =>
  Promise.resolve(answers.get(host) ?? []);
let httpServer: Server;
let tlsServer: Server;
let httpPort: number;
let tlsPort: number;
let generation = 0;
const served = { count: 0 };

function at(address: string): ResolvedAddress[] {
  return [{ address, family: IPV4 }];
}

const listening = z.object({ port: z.number() });

function handler(request: IncomingMessage, response: ServerResponse) {
  served.count += 1;
  const redirects: Record<string, string> = {
    '/to-metadata': `http://${METADATA}/`,
    '/same-origin': '/',
    '/cross-origin': `http://other.test:${String(httpPort)}/`,
    '/downgrade': `http://pinned.test:${String(httpPort)}/`,
  };
  const location = redirects[request.url ?? ''];
  if (location === undefined) {
    response.writeHead(OK);
    response.end('ok');
    return;
  }
  response.writeHead(FOUND, { location });
  response.end();
}

function workspace(): OutboundScope {
  return { kind: 'workspace', workspaceId: randomUUID() };
}

function exceptionFor(
  scope: OutboundScope,
  host: string,
  port: number,
  scheme: 'http' | 'https' = 'http',
): OutboundException {
  return { scope, scheme, host, port, address: LOOPBACK };
}

function policy(
  scope: OutboundScope,
  exceptions: OutboundException[],
  purpose?: OutboundPurpose,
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

beforeAll(async () => {
  httpServer = createServer(handler);
  tlsServer = createTlsServer({ cert: CERT, key: KEY }, handler);
  await new Promise<void>((done) => httpServer.listen(0, LOOPBACK, done));
  await new Promise<void>((done) => tlsServer.listen(0, LOOPBACK, done));
  httpPort = listening.parse(httpServer.address()).port;
  tlsPort = listening.parse(tlsServer.address()).port;
});

afterAll(async () => {
  await new Promise((done) => httpServer.close(done));
  await new Promise((done) => tlsServer.close(done));
});

describe('createPolicyFetch', () => {
  it('refuses a literal private address without an exception and allows it with one', async () => {
    const scope = workspace();
    const url = `http://${LOOPBACK}:${String(httpPort)}/`;
    await expect(policy(scope, [])(url)).rejects.toBeInstanceOf(
      OutboundRefusedError,
    );
    const allowed = policy(scope, [exceptionFor(scope, LOOPBACK, httpPort)]);
    expect((await allowed(url)).status).toBe(OK);
  });

  it('never applies an exception to a provider OAuth request, so an excepted provider host resolving private is refused before connecting', async () => {
    const scope = workspace();
    answers.set('provider.test', at(LOOPBACK));
    const excepted = [
      { ...exceptionFor(scope, 'provider.test', 443, 'https') },
      { ...exceptionFor(scope, LOOPBACK, 443, 'https') },
    ];
    const before = served.count;
    for (const url of ['https://provider.test/oauth', `https://${LOOPBACK}/`]) {
      const refused: unknown = await policy(
        scope,
        excepted,
        'provider-oauth',
      )(url).catch((reason: unknown) => reason);
      expect(refused).toMatchObject({ kind: 'address', dispatched: false });
    }
    answers.set('provider.test', at(METADATA));
    expect(
      await policy(
        scope,
        [],
        'provider-oauth',
      )('https://provider.test/').catch((reason: unknown) => reason),
    ).toMatchObject({ kind: 'address', dispatched: false });
    expect(served.count).toBe(before);
    answers.delete('provider.test');
  });

  it('refuses provider OAuth requests that are not https on port 443 or carry URL credentials', async () => {
    for (const url of [
      `http://${LOOPBACK}:${String(httpPort)}/`,
      `https://pinned.test:${String(tlsPort)}/`,
    ])
      expect(
        await policy(
          workspace(),
          [],
          'provider-oauth',
        )(url).catch((reason: unknown) => reason),
      ).toMatchObject({ kind: 'insecure', dispatched: false });
    await expect(
      policy(
        workspace(),
        [],
        'provider-oauth',
      )('https://user:pass@provider.test/'),
    ).rejects.toThrow();
  });

  it('refuses a literal metadata address before connecting', async () => {
    await expect(
      policy(workspace(), [])(`http://${METADATA}/latest/meta-data/`),
    ).rejects.toBeInstanceOf(OutboundRefusedError);
  });

  it('re-checks DNS on every new connection, so a rebinding host is refused', async () => {
    const scope = workspace();
    const pinned = policy(scope, [
      exceptionFor(scope, 'rebind.test', httpPort),
    ]);
    const url = `http://rebind.test:${String(httpPort)}/`;
    answers.set('rebind.test', at(LOOPBACK));
    expect((await pinned(url)).status).toBe(OK);
    answers.set('rebind.test', at(METADATA));
    await expect(pinned(url)).rejects.toThrow();
  });

  it('refuses a host whose answers mix an allowed and a refused address', async () => {
    const scope = workspace();
    answers.set('mixed.test', [
      { address: LOOPBACK, family: IPV4 },
      { address: METADATA, family: IPV4 },
    ]);
    await expect(
      policy(scope, [exceptionFor(scope, 'mixed.test', httpPort)])(
        `http://mixed.test:${String(httpPort)}/`,
      ),
    ).rejects.toThrow();
  });

  it('keeps one workspace exception from admitting another workspace', async () => {
    const owner = workspace();
    const other = workspace();
    answers.set('shared.test', at(LOOPBACK));
    const url = `http://shared.test:${String(httpPort)}/`;
    expect(
      (await policy(owner, [exceptionFor(owner, 'shared.test', httpPort)])(url))
        .status,
    ).toBe(OK);
    await expect(
      policy(other, [exceptionFor(owner, 'shared.test', httpPort)])(url),
    ).rejects.toBeInstanceOf(OutboundRefusedError);
  });

  it('keeps the TLS hostname check while connecting to the pinned address', async () => {
    const scope = workspace();
    answers.set('pinned.test', at(LOOPBACK));
    answers.set('wrong-name.test', at(LOOPBACK));
    const ok = policy(scope, [
      exceptionFor(scope, 'pinned.test', tlsPort, 'https'),
      exceptionFor(scope, 'wrong-name.test', tlsPort, 'https'),
    ]);
    expect((await ok(`https://pinned.test:${String(tlsPort)}/`)).status).toBe(
      OK,
    );
    await expect(
      ok(`https://wrong-name.test:${String(tlsPort)}/`),
    ).rejects.toThrow();
  });

  it('never sends a credentialed request over plain http to a non-excepted host', async () => {
    answers.set('plain.test', at(LOOPBACK));
    await expect(
      policy(workspace(), [])(`http://plain.test:${String(httpPort)}/`),
    ).rejects.toThrow('credentials are never sent over plain http');
  });

  it('keeps manual and error redirect modes and refuses follow by default', async () => {
    const scope = workspace();
    answers.set('redirect.test', at(LOOPBACK));
    const send = policy(scope, [
      exceptionFor(scope, 'redirect.test', httpPort),
    ]);
    const url = `http://redirect.test:${String(httpPort)}/same-origin`;
    expect((await send(url, { redirect: 'manual' })).status).toBe(FOUND);
    await expect(send(url, { redirect: 'error' })).rejects.toThrow(
      'redirects are not followed for this request',
    );
    await expect(send(url)).rejects.toThrow(
      'redirects are not followed for this request',
    );
  });

  it('refuses every redirect that starts at or reaches an exception, even for public reads', async () => {
    const scope = workspace();
    answers.set('redirect.test', at(LOOPBACK));
    answers.set('pinned.test', at(LOOPBACK));
    const send = policy(
      scope,
      [
        exceptionFor(scope, 'redirect.test', httpPort),
        exceptionFor(scope, 'pinned.test', tlsPort, 'https'),
      ],
      'public-read',
    );
    const base = `http://redirect.test:${String(httpPort)}`;
    await expect(send(`${base}/to-metadata`)).rejects.toThrow(
      'redirects never involve a network exception',
    );
    await expect(send(`${base}/same-origin`)).rejects.toThrow(
      'redirects never involve a network exception',
    );
    await expect(
      send(`${base}/same-origin`, { method: 'POST', body: 'payload' }),
    ).rejects.toThrow('only reads follow redirects');
    await expect(
      send(`https://pinned.test:${String(tlsPort)}/downgrade`),
    ).rejects.toThrow('redirect would downgrade to plain http');
  });
});

describe('the authoritative policy loader', () => {
  function authority(scope: OutboundScope, exceptions: OutboundException[]) {
    const state = { snapshot: { generation: 1, exceptions }, loads: 0 };
    const client = () =>
      createPolicyFetch({
        scope,
        purpose: 'delivery',
        loadPolicy: () => {
          state.loads += 1;
          return Promise.resolve(state.snapshot);
        },
        resolve,
        ca: CERT,
      });
    return { state, client };
  }

  it('latches a client refused once the authority moves on, even if the old generation returns', async () => {
    const scope = workspace();
    answers.set('revoke.test', at(LOOPBACK));
    const url = `http://revoke.test:${String(httpPort)}/`;
    const { state, client } = authority(scope, [
      exceptionFor(scope, 'revoke.test', httpPort),
    ]);
    const older = client();
    expect((await older(url)).status).toBe(OK);
    state.snapshot = { generation: 2, exceptions: [] };
    await expect(older(url)).rejects.toThrow('the network policy changed');
    state.snapshot = {
      generation: 1,
      exceptions: [exceptionFor(scope, 'revoke.test', httpPort)],
    };
    await expect(older(url)).rejects.toThrow('the network policy changed');
  });

  it('keeps a removed exception refused after churn, for old and fresh clients alike', async () => {
    const scope = workspace();
    answers.set('churn.test', at(LOOPBACK));
    const url = `http://churn.test:${String(httpPort)}/`;
    const { state, client } = authority(scope, [
      exceptionFor(scope, 'churn.test', httpPort),
    ]);
    const older = client();
    expect((await older(url)).status).toBe(OK);
    state.snapshot = { generation: 2, exceptions: [] };
    for (const other of Array.from({ length: CHURN }, () => workspace()))
      await expect(
        policy(other, [])(`http://${LOOPBACK}:${String(httpPort)}/`),
      ).rejects.toBeInstanceOf(OutboundRefusedError);
    await expect(older(url)).rejects.toThrow('the network policy changed');
    await expect(client()(url)).rejects.toThrow('churn.test is not allowed');
  });

  it('refuses before any connection when the loader fails, returns a bad shape or another scope, and retries a transient failure', async () => {
    const scope = workspace();
    answers.set('loader.test', at(LOOPBACK));
    const url = `http://loader.test:${String(httpPort)}/`;
    const good = {
      generation: 1,
      exceptions: [exceptionFor(scope, 'loader.test', httpPort)],
    };
    const before = served.count;
    const outcomes = [
      () => Promise.reject(new Error('database unavailable')),
      (): Promise<unknown> => {
        throw new Error('loader threw before returning');
      },
      () =>
        Promise.resolve({
          generation: 1,
          exceptions: [
            {
              ...exceptionFor(scope, 'loader.test', httpPort),
              cidr: '0.0.0.0/0',
            },
          ],
        }),
      () => Promise.resolve({ generation: 'one', exceptions: [] }),
      () =>
        Promise.resolve({
          generation: 1,
          exceptions: [exceptionFor(workspace(), 'loader.test', httpPort)],
        }),
    ];
    for (const loadPolicy of outcomes)
      await expect(
        createPolicyFetch({ scope, loadPolicy, resolve })(url),
      ).rejects.toBeInstanceOf(OutboundRefusedError);
    expect(served.count).toBe(before);
    const flaky = { failures: 1 };
    const send = createPolicyFetch({
      scope,
      resolve,
      loadPolicy: () => {
        if (flaky.failures > 0) {
          flaky.failures -= 1;
          return Promise.reject(new Error('database unavailable'));
        }
        return Promise.resolve(good);
      },
    });
    await expect(send(url)).rejects.toThrow(
      'the network policy could not be loaded',
    );
    expect((await send(url)).status).toBe(OK);
  });

  it('shares one initial load across concurrent first requests, then loads afresh per request', async () => {
    const scope = workspace();
    answers.set('shared.test', at(LOOPBACK));
    const url = `http://shared.test:${String(httpPort)}/`;
    const { state, client } = authority(scope, [
      exceptionFor(scope, 'shared.test', httpPort),
    ]);
    const send = client();
    const first = await Promise.all([send(url), send(url), send(url)]);
    expect(first.map((response) => response.status)).toEqual([OK, OK, OK]);
    expect(state.loads).toBe(1);
    expect((await send(url)).status).toBe(OK);
    expect(state.loads).toBe(2);
  });
});

describe('the Response returned through the policy fetch', () => {
  const NO_CONTENT = 204;
  const NOT_FOUND = 404;
  const BROKEN = 500;
  const CREATED = 201;
  const FIRST_CHUNK = 'first';
  const events = {
    streamClosed: 0,
    hangReceived: 0,
    hangClosed: 0,
    declaredClosed: 0,
  };
  const overCap = gzipSync(Buffer.alloc(OUTBOUND_MAX_RESPONSE_BYTES * 2, 'a'));
  let bodyServer: Server;
  let bodyPort: number;
  const status = /^\/status\/(\d+)$/;

  function bodyHandler(request: IncomingMessage, response: ServerResponse) {
    const code = status.exec(request.url ?? '')?.[1];
    if (code !== undefined) {
      response.writeHead(Number(code), `reason ${code}`, { 'x-probe': code });
      response.end(Number(code) === NO_CONTENT ? undefined : `body ${code}`);
      return;
    }
    if (request.url === '/gzip-over-cap') {
      response.writeHead(OK, {
        'content-encoding': 'gzip',
        'content-length': String(overCap.byteLength),
      });
      response.end(overCap);
      return;
    }
    if (request.url === '/declared-over-cap') {
      response.on('close', () => {
        events.declaredClosed += 1;
      });
      response.writeHead(OK, {
        'content-length': String(OUTBOUND_MAX_RESPONSE_BYTES + 1),
      });
      response.write(FIRST_CHUNK);
      return;
    }
    if (request.url === '/stream') {
      response.on('close', () => {
        events.streamClosed += 1;
      });
      response.writeHead(OK);
      response.write(FIRST_CHUNK);
      return;
    }
    request.on('close', () => {
      events.hangClosed += 1;
    });
    events.hangReceived += 1;
  }

  function local(purpose?: OutboundPurpose) {
    const scope = workspace();
    return policy(scope, [exceptionFor(scope, LOOPBACK, bodyPort)], purpose);
  }

  function url(path: string): string {
    return `http://${LOOPBACK}:${String(bodyPort)}${path}`;
  }

  beforeAll(async () => {
    bodyServer = createServer(bodyHandler);
    await new Promise<void>((done) => bodyServer.listen(0, LOOPBACK, done));
    bodyPort = listening.parse(bodyServer.address()).port;
  });

  afterAll(async () => {
    bodyServer.closeAllConnections();
    await new Promise((done) => bodyServer.close(done));
  });

  it.each([OK, CREATED, NOT_FOUND, BROKEN])(
    'keeps status %i, its reason, headers and body',
    async (code) => {
      const response = await local()(url(`/status/${String(code)}`));
      expect(response.status).toBe(code);
      expect(response.ok).toBe(code < BROKEN && code !== NOT_FOUND);
      expect(response.statusText).toBe(`reason ${String(code)}`);
      expect(response.headers.get('x-probe')).toBe(String(code));
      expect(await response.text()).toBe(`body ${String(code)}`);
    },
  );

  it('keeps a null body for 204 and HEAD responses', async () => {
    const send = local();
    expect((await send(url(`/status/${String(NO_CONTENT)}`))).body).toBeNull();
    expect(
      (await send(url(`/status/${String(OK)}`), { method: 'HEAD' })).body,
    ).toBeNull();
  });

  it('streams the body before it ends and cancels the upstream on cancel', async () => {
    const response = await local()(url('/stream'));
    const { body } = response;
    expect(body).not.toBeNull();
    const reader = body?.getReader();
    const chunk = await reader?.read();
    expect(chunk?.value).toEqual(new TextEncoder().encode(FIRST_CHUNK));
    await reader?.cancel();
    await vi.waitFor(() => {
      expect(events.streamClosed).toBeGreaterThan(0);
    });
  });

  it('errors the stream once the decoded body passes the size cap', async () => {
    const response = await local('public-read')(url('/gzip-over-cap'));
    const reader: ReadableStreamDefaultReader<Uint8Array> | undefined =
      response.body?.getReader();
    let received = 0;
    const drain = async (): Promise<void> => {
      for (;;) {
        const chunk = await reader?.read();
        if (chunk === undefined || chunk.done) return;
        received += chunk.value.byteLength;
      }
    };
    const error: unknown = await drain().catch((reason: unknown) => reason);
    expect(refusalOutcome(error)).toBe('refused-size');
    expect(received).toBeLessThanOrEqual(OUTBOUND_MAX_RESPONSE_BYTES);
  });

  it('refuses a declared length over the size cap before reading the body', async () => {
    const error: unknown = await local('public-read')(
      url('/declared-over-cap'),
    ).catch((reason: unknown) => reason);
    expect(refusalOutcome(error)).toBe('refused-size');
    await vi.waitFor(() => {
      expect(events.declaredClosed).toBe(1);
    });
  });

  it('propagates an abort before headers and during the body', async () => {
    const early = new AbortController();
    const pending = local()(url('/hang'), { signal: early.signal });
    await vi.waitFor(() => {
      expect(events.hangReceived).toBe(1);
    });
    early.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => {
      expect(events.hangClosed).toBe(1);
    });

    const late = new AbortController();
    const response = await local()(url('/stream'), { signal: late.signal });
    const reader = response.body?.getReader();
    await reader?.read();
    late.abort();
    await expect(reader?.read()).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('refusal kinds', () => {
  it.each([
    {
      name: 'a private literal',
      kind: 'address',
      run: () => policy(workspace(), [])(`http://${LOOPBACK}:1/`),
    },
    {
      name: 'a name that does not resolve',
      kind: 'unresolved',
      run: () =>
        createPolicyFetch({
          scope: workspace(),
          loadPolicy: () => Promise.resolve({ generation: 1, exceptions: [] }),
          resolve: () => Promise.reject(new Error('no answer')),
        })('https://missing.test/'),
    },
    {
      name: 'credentials over plain http',
      kind: 'insecure',
      run: () => policy(workspace(), [])('http://public.test/'),
    },
    {
      name: 'a credentialed redirect',
      kind: 'redirect',
      run: () => {
        answers.set('hop.test', at(LOOPBACK));
        const scope = workspace();
        return policy(scope, [exceptionFor(scope, 'hop.test', httpPort)])(
          `http://hop.test:${String(httpPort)}/same-origin`,
        );
      },
    },
    {
      name: 'a policy that cannot load',
      kind: 'policy',
      run: () =>
        createPolicyFetch({
          scope: workspace(),
          loadPolicy: () => Promise.reject(new Error('down')),
          resolve,
        })('https://public.test/'),
    },
  ])('tags $name as $kind', async ({ kind, run }) => {
    await expect(run()).rejects.toMatchObject({ kind });
  });
});
