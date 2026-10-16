import net from 'node:net';
import tls from 'node:tls';

import { refusalOutcome, refusedBeforeDispatch } from '@openlisten/core';
import { deniedPolicyFetch, testConfig } from '@openlisten/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  ANTHROPIC_API_URL,
  OPENAI_API_URL,
  TYPESAFE_API_URL,
} from '../src/constants.ts';
import { resolveJev } from '../src/jev/resolveJev.ts';
import { resolveLlm } from '../src/providers/resolveLlm.ts';
import type { OutboundFetch } from '@openlisten/core';

const PRICES = {
  LLM_PRICE_INPUT_PER_MTOK: '1',
  LLM_PRICE_OUTPUT_PER_MTOK: '1',
};
const request = {
  system: 's',
  prompt: 'p',
  schema: z.object({}),
  schemaName: 'out',
};

function llmCall(values: Parameters<typeof testConfig>[0]) {
  return (fetch: OutboundFetch) => {
    const llm = resolveLlm(testConfig(values).config, fetch);
    if (llm.status !== 'ready') throw new Error(llm.reason);
    return llm.setup.provider.complete(request);
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fixed vendor hosts through a denying policy', () => {
  it.each([
    {
      name: 'OpenAI',
      host: new URL(OPENAI_API_URL).hostname,
      call: llmCall({
        ...PRICES,
        LLM_PROVIDER: 'openai',
        OPENAI_API_KEY: 'invented-key',
        LLM_MODEL: 'invented-model',
      }),
    },
    {
      name: 'Anthropic',
      host: new URL(ANTHROPIC_API_URL).hostname,
      call: llmCall({
        ...PRICES,
        LLM_PROVIDER: 'anthropic',
        ANTHROPIC_API_KEY: 'invented-key',
      }),
    },
    {
      name: 'TypeSafe',
      host: new URL(TYPESAFE_API_URL).hostname,
      call: (fetch: OutboundFetch) => {
        const jev = resolveJev(
          testConfig({ TYPESAFE_API_KEY: 'invented-key' }).config,
          fetch,
        );
        if (jev.status !== 'ready') throw new Error(jev.reason);
        return jev.setup.classifier.classify({
          project: { name: 'p', description: 'd' },
          packs: [],
          text: 't',
        });
      },
    },
  ])(
    '$name resolves its official host, is refused before sending and opens no socket',
    async ({ host, call }) => {
      const sockets = vi.spyOn(net.Socket.prototype, 'connect');
      const tlsSockets = vi.spyOn(tls, 'connect');
      const { fetch, resolved } = deniedPolicyFetch('credentialed');
      const error: unknown = await call(fetch).catch(
        (reason: unknown) => reason,
      );
      expect(refusalOutcome(error)).toBe('refused-address');
      expect(refusedBeforeDispatch(error)).toBe(true);
      expect(resolved.length).toBeGreaterThan(0);
      expect(new Set(resolved)).toEqual(new Set([host]));
      expect(sockets).not.toHaveBeenCalled();
      expect(tlsSockets).not.toHaveBeenCalled();
    },
  );
});
