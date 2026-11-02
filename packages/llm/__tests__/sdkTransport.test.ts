import { createServer, type Server } from 'node:http';

import {
  createPolicyFetch,
  refusalOutcome,
  refusedBeforeDispatch,
  type OutboundFetch,
  type OutboundScope,
} from '@openlisten/core';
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

import {
  ANTHROPIC_API_URL,
  OPENAI_API_URL,
  TYPESAFE_API_URL,
} from '../src/constants.ts';
import { createJevClassifier } from '../src/jev/createJevClassifier.ts';
import { createAnthropicProvider } from '../src/providers/createAnthropicProvider.ts';
import { createOpenAiProvider } from '../src/providers/createOpenAiProvider.ts';

const LOOPBACK = '127.0.0.1';
const REDIRECT_STATUS = 307;
const INVENTED_ENV_URL = 'https://invented-env.example';
const scope: OutboundScope = { kind: 'workspace', workspaceId: 'sdk-test' };
const request = {
  system: 's',
  prompt: 'p',
  schema: z.object({}),
  schemaName: 'out',
};

const hits = { approved: 0, private: 0 };
const ports = { approved: 0, private: 0 };
const servers: Server[] = [];

async function listen(server: Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, LOOPBACK, resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string')
    throw new Error('no port');
  return address.port;
}

beforeAll(async () => {
  const blocked = createServer();
  blocked.on('connection', (socket) => {
    hits.private += 1;
    socket.destroy();
  });
  ports.private = await listen(blocked);
  ports.approved = await listen(
    createServer((request, response) => {
      hits.approved += 1;
      response
        .writeHead(REDIRECT_STATUS, {
          location: `http://${LOOPBACK}:${String(ports.private)}/`,
        })
        .end();
    }),
  );
});

afterEach(() => {
  hits.approved = 0;
  hits.private = 0;
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await Promise.all(
    servers.map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

function routedPolicyFetch() {
  const seen: string[] = [];
  const policy = createPolicyFetch({
    scope,
    purpose: 'credentialed',
    loadPolicy: () =>
      Promise.resolve({
        generation: 0,
        exceptions: [
          {
            scope,
            scheme: 'http',
            host: LOOPBACK,
            port: ports.approved,
            address: LOOPBACK,
          },
        ],
      }),
  });
  const fetch: OutboundFetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    seen.push(url.href);
    return policy(
      new URL(
        `${url.pathname}${url.search}`,
        `http://${LOOPBACK}:${String(ports.approved)}`,
      ),
      init,
    );
  };
  return { fetch, seen };
}

async function refusal(run: () => Promise<unknown>) {
  const error: unknown = await run().catch((reason: unknown) => reason);
  return refusalOutcome(error) !== null && !refusedBeforeDispatch(error);
}

describe('SDK transports', () => {
  it('sends Anthropic to the fixed endpoint and keeps its redirect inside the injected fetch', async () => {
    vi.stubEnv('ANTHROPIC_BASE_URL', INVENTED_ENV_URL);
    const { fetch, seen } = routedPolicyFetch();
    const llm = createAnthropicProvider({
      apiKey: 'invented-key',
      model: 'claude-sonnet-5-5',
      effort: 'low',
      maxTokens: 100,
      timeoutMs: 1000,
      fetch,
    });
    expect(await refusal(() => llm.complete(request))).toBe(true);
    expect(seen).toEqual([`${ANTHROPIC_API_URL}/v1/messages?beta=true`]);
    expect(hits).toEqual({ approved: 1, private: 0 });
  });

  it('sends OpenAI to the fixed endpoint and keeps its redirect inside the injected fetch', async () => {
    vi.stubEnv('OPENAI_BASE_URL', INVENTED_ENV_URL);
    const { fetch, seen } = routedPolicyFetch();
    const llm = createOpenAiProvider({
      kind: 'openai',
      apiKey: 'invented-key',
      model: 'invented-model',
      maxTokens: 100,
      timeoutMs: 1000,
      baseURL: OPENAI_API_URL,
      fetch,
    });
    expect(await refusal(() => llm.complete(request))).toBe(true);
    expect(seen).toEqual([`${OPENAI_API_URL}/chat/completions`]);
    expect(hits).toEqual({ approved: 1, private: 0 });
  });

  it('sends Jev to the fixed endpoint and keeps its redirect inside the injected fetch', async () => {
    vi.stubEnv('TYPESAFE_BASE_URL', INVENTED_ENV_URL);
    const { fetch, seen } = routedPolicyFetch();
    const jev = createJevClassifier({
      apiKey: 'invented-key',
      model: 'jev-1.13.0',
      timeoutMs: 1000,
      minLabelConfidence: 0.5,
      fetch,
    });
    expect(
      await refusal(() =>
        jev.classify({
          project: { name: 'p', description: 'd' },
          packs: [],
          text: 't',
        }),
      ),
    ).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.startsWith(TYPESAFE_API_URL)).toBe(true);
    expect(hits).toEqual({ approved: 1, private: 0 });
  });
});
