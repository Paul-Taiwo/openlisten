import { loadConfig } from '@openlisten/core';
import { describe, expect, it } from 'vitest';

import { checkLlm } from '../src/providers/checkLlm.ts';

const base = {
  DATABASE_URL: 'postgres://localhost/db',
  REDIS_URL: 'redis://localhost:6379',
};

function recorder(status: number) {
  const urls: string[] = [];
  const redirects: RequestInit['redirect'][] = [];
  const fetcher = ((input: string | URL | Request, init?: RequestInit) => {
    urls.push(input instanceof Request ? input.url : String(input));
    redirects.push(init?.redirect);
    return Promise.resolve(
      new Response(
        JSON.stringify({
          id: 'model',
          type: 'model',
          object: 'model',
          display_name: 'Model',
          created_at: '2026-01-01T00:00:00Z',
          created: 0,
          owned_by: 'me',
        }),
        { status, headers: { 'content-type': 'application/json' } },
      ),
    );
  }) as typeof fetch;
  return { urls, redirects, fetcher };
}

describe('checkLlm', () => {
  it('reports what is missing without a request', async () => {
    const { urls, fetcher } = recorder(200);
    const result = await checkLlm(
      loadConfig({ ...base, LLM_PROVIDER: 'anthropic' }),
      fetcher,
    );
    expect(result).toEqual({
      status: 'missing',
      reason: 'ANTHROPIC_API_KEY is not set',
    });
    expect(urls).toEqual([]);
  });

  it('looks up the configured model, which costs nothing', async () => {
    const { urls, redirects, fetcher } = recorder(200);
    expect(
      await checkLlm(
        loadConfig({
          ...base,
          LLM_PROVIDER: 'ollama',
          LLM_MODEL: 'llama3',
          OLLAMA_BASE_URL: 'http://ollama.internal:11434/v1',
        }),
        fetcher,
      ),
    ).toEqual({ status: 'ok' });
    expect(urls).toEqual(['http://ollama.internal:11434/v1/models/llama3']);
    expect(redirects).toEqual(['error']);
  });

  it('fails when the provider rejects the key or model', async () => {
    const { fetcher } = recorder(401);
    expect(
      await checkLlm(
        loadConfig({
          ...base,
          LLM_PROVIDER: 'anthropic',
          ANTHROPIC_API_KEY: 'bad',
          LLM_PRICE_INPUT_PER_MTOK: '3',
          LLM_PRICE_OUTPUT_PER_MTOK: '15',
        }),
        fetcher,
      ),
    ).toEqual({ status: 'failed' });
  });
});
