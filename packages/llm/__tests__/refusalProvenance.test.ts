import Anthropic from '@anthropic-ai/sdk';
import {
  OutboundRefusedError,
  refusalOutcome,
  refusedBeforeDispatch,
  type OutboundFetch,
} from '@openlisten/core';
import { APIConnectionError, APIError } from '@typesafe-ai/sdk';
import OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createJevClassifier } from '../src/jev/createJevClassifier.ts';
import { createAnthropicProvider } from '../src/providers/createAnthropicProvider.ts';
import { createOpenAiProvider } from '../src/providers/createOpenAiProvider.ts';
import { LlmRejectedError } from '../src/providers/llmRejectedError.ts';

const UNAUTHORIZED = 401;
const SERVER_ERROR = 500;
const request = {
  system: 's',
  prompt: 'p',
  schema: z.object({}),
  schemaName: 'out',
};

const wrappers = [
  {
    name: 'OpenAI',
    wrap: (cause: Error) => new OpenAI.APIConnectionError({ cause }),
  },
  {
    name: 'Anthropic',
    wrap: (cause: Error) => new Anthropic.APIConnectionError({ cause }),
  },
  {
    name: 'TypeSafe',
    wrap: (cause: Error) => new APIConnectionError(undefined, { cause }),
  },
];

describe('SDK connection-error wrappers around a policy refusal', () => {
  it.each(wrappers)(
    '$name keeps an unsent refusal free and a sent one charged',
    ({ wrap }) => {
      expect(
        refusedBeforeDispatch(
          wrap(new OutboundRefusedError('address', 'denied', false)),
        ),
      ).toBe(true);
      expect(
        refusedBeforeDispatch(
          wrap(new OutboundRefusedError('address', 'denied')),
        ),
      ).toBe(false);
    },
  );

  it.each(wrappers)('$name keeps the typed refusal kind', ({ wrap }) => {
    expect(
      refusalOutcome(
        wrap(new OutboundRefusedError('unresolved', 'missing.test', false)),
      ),
    ).toBe('refused-unresolved');
  });

  it.each(wrappers)(
    '$name never frees a wrapper that sits under a provider response',
    ({ wrap }) => {
      expect(
        refusedBeforeDispatch(
          new LlmRejectedError(UNAUTHORIZED, {
            cause: wrap(new OutboundRefusedError('address', 'denied', false)),
          }),
        ),
      ).toBe(false);
    },
  );

  it('treats real provider HTTP errors as charged', () => {
    const headers = new Headers();
    expect(
      refusedBeforeDispatch(
        new OpenAI.InternalServerError(
          SERVER_ERROR,
          undefined,
          undefined,
          headers,
        ),
      ),
    ).toBe(false);
    expect(
      refusedBeforeDispatch(
        new Anthropic.InternalServerError(
          SERVER_ERROR,
          undefined,
          undefined,
          headers,
        ),
      ),
    ).toBe(false);
    expect(
      refusedBeforeDispatch(APIError.fromResponse(SERVER_ERROR, {}, headers)),
    ).toBe(false);
  });
});

describe('one reservation, one request', () => {
  const failures: [string, () => Promise<Response>][] = [
    ['a network failure', () => Promise.reject(new TypeError('fetch failed'))],
    [
      'a server error',
      () =>
        Promise.resolve(
          Response.json({ error: 'busy' }, { status: SERVER_ERROR }),
        ),
    ],
  ];
  const calls: [string, (fetch: OutboundFetch) => Promise<unknown>][] = [
    [
      'OpenAI',
      (fetch) =>
        createOpenAiProvider({
          kind: 'openai',
          apiKey: 'invented-key',
          model: 'invented-model',
          maxTokens: 100,
          timeoutMs: 1000,
          baseURL: 'https://openai.test/v1',
          fetch,
        }).complete(request),
    ],
    [
      'Anthropic',
      (fetch) =>
        createAnthropicProvider({
          apiKey: 'invented-key',
          model: 'claude-sonnet-5-5',
          effort: 'low',
          maxTokens: 100,
          timeoutMs: 1000,
          fetch,
        }).complete(request),
    ],
    [
      'TypeSafe',
      (fetch) =>
        createJevClassifier({
          apiKey: 'invented-key',
          model: 'jev-1.13.0',
          timeoutMs: 1000,
          minLabelConfidence: 0.5,
          fetch,
        }).classify({
          project: { name: 'p', description: 'd' },
          packs: [],
          text: 't',
        }),
    ],
  ];

  it.each(
    calls.flatMap(([name, call]) =>
      failures.map(([failure, respond]) => ({ name, call, failure, respond })),
    ),
  )(
    '$name sends exactly one request after $failure',
    async ({ call, respond }) => {
      const fetch = vi.fn<OutboundFetch>(respond);
      await expect(call(fetch)).rejects.toThrow();
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
});
