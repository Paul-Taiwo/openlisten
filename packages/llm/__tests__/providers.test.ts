import Anthropic from '@anthropic-ai/sdk';
import { loadConfig } from '@openlisten/core';
import OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createAnthropicProvider } from '../src/providers/createAnthropicProvider.ts';
import { createOpenAiProvider } from '../src/providers/createOpenAiProvider.ts';
import { resolveLlm } from '../src/providers/resolveLlm.ts';

const schema = z.object({ results: z.array(z.object({ ref: z.string() })) });
const request = { system: 'sys', prompt: 'posts', schema, schemaName: 'out' };

function recordingFetch(body: unknown) {
  const sent: Record<string, unknown>[] = [];
  const headers: Headers[] = [];
  const fetch = (...args: [string | URL | Request, RequestInit?]) => {
    const [, init] = args;
    sent.push(
      z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.string().parse(init?.body))),
    );
    headers.push(new Headers(init?.headers));
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { fetch, sent, headers };
}

const anthropicMessage = (stopReason: string, text: string) => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-5-5',
  content: [{ type: 'text', text }],
  stop_reason: stopReason,
  stop_sequence: null,
  usage: {
    input_tokens: 1000,
    output_tokens: 200,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  },
});

describe('Anthropic provider', () => {
  function provider(model: string, body: unknown) {
    const recorder = recordingFetch(body);
    const client = new Anthropic({
      apiKey: 'test-key',
      fetch: recorder.fetch,
      maxRetries: 0,
    });
    return {
      ...recorder,
      llm: createAnthropicProvider({
        apiKey: 'test-key',
        model,
        effort: 'low',
        maxTokens: 8000,
        timeoutMs: 1000,
        client,
      }),
    };
  }

  it('asks Claude Sonnet 5.5 for structured output with server-side fallback', async () => {
    const { llm, sent, headers } = provider(
      'claude-sonnet-5-5',
      anthropicMessage('end_turn', '{"results":[{"ref":"m1"}]}'),
    );
    const outcome = await llm.complete(request);
    expect(outcome).toEqual({
      status: 'ok',
      value: { results: [{ ref: 'm1' }] },
      usage: { inputTokens: 1000, outputTokens: 200 },
    });
    expect(sent[0]).toMatchObject({
      model: 'claude-sonnet-5-5',
      fallbacks: 'default',
      max_tokens: 8000,
      output_config: { effort: 'low', format: { type: 'json_schema' } },
      system: 'sys',
    });
    expect(headers[0]?.get('anthropic-beta')).toContain(
      'server-side-fallback-2026-07-01',
    );
  });

  it('sends no fallback for a model without server-side fallback', async () => {
    const { llm, sent } = provider(
      'claude-haiku-5-5',
      anthropicMessage('end_turn', '{"results":[]}'),
    );
    await llm.complete(request);
    expect(sent[0]).not.toHaveProperty('fallbacks');
  });

  it('reports a refusal and a truncated answer without parsing them', async () => {
    const refused = provider(
      'claude-sonnet-5-5',
      anthropicMessage('refusal', ''),
    );
    expect((await refused.llm.complete(request)).status).toBe('refused');
    const truncated = provider(
      'claude-sonnet-5-5',
      anthropicMessage('max_tokens', '{"results":['),
    );
    expect((await truncated.llm.complete(request)).status).toBe('invalid');
  });
});

describe('Anthropic billing', () => {
  it('counts every billed attempt, including a declined one before a fallback', async () => {
    const message = {
      ...anthropicMessage('end_turn', '{"results":[]}'),
      usage: {
        input_tokens: 1000,
        output_tokens: 200,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        iterations: [
          {
            type: 'message',
            model: 'claude-sonnet-5-5',
            input_tokens: 1000,
            output_tokens: 150,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
            cache_creation: null,
          },
          {
            type: 'fallback_message',
            model: 'claude-sonnet-5',
            input_tokens: 1000,
            output_tokens: 200,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
            cache_creation: null,
          },
        ],
      },
    };
    const recorder = recordingFetch(message);
    const llm = createAnthropicProvider({
      apiKey: 'k',
      model: 'claude-sonnet-5-5',
      effort: 'low',
      maxTokens: 8000,
      timeoutMs: 1000,
      client: new Anthropic({
        apiKey: 'k',
        fetch: recorder.fetch,
        maxRetries: 0,
      }),
    });
    expect((await llm.complete(request)).usage).toEqual({
      inputTokens: 2000,
      outputTokens: 350,
    });
    expect(llm.billedCallsPerRequest).toBe(2);
  });

  it('only uses server-side fallback where the fallback model costs the same', () => {
    const llm = createAnthropicProvider({
      apiKey: 'k',
      model: 'claude-opus-5-5',
      effort: 'low',
      maxTokens: 8000,
      timeoutMs: 1000,
    });
    expect(llm.billedCallsPerRequest).toBe(1);
  });

  it('does not let either SDK retry a failed call on its own', async () => {
    let calls = 0;
    const fetch = () => {
      calls += 1;
      return Promise.resolve(new Response('{}', { status: 500 }));
    };
    const anthropic = createAnthropicProvider({
      apiKey: 'k',
      model: 'claude-sonnet-5-5',
      effort: 'low',
      maxTokens: 8000,
      timeoutMs: 1000,
      fetch,
    });
    await expect(anthropic.complete(request)).rejects.toThrow();
    const openai = createOpenAiProvider({
      kind: 'openai',
      apiKey: 'k',
      model: 'm',
      maxTokens: 4000,
      timeoutMs: 1000,
      fetch,
    });
    await expect(openai.complete(request)).rejects.toThrow();
    expect(calls).toBe(2);
  });
});

describe('OpenAI-compatible provider', () => {
  const completion = (content: string, usage = true) => ({
    id: 'c1',
    object: 'chat.completion',
    created: 0,
    model: 'm',
    choices: [
      {
        index: 0,
        finish_reason: 'stop',
        message: { role: 'assistant', content, refusal: null },
      },
    ],
    ...(usage
      ? { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }
      : {}),
  });

  function provider(kind: 'openai' | 'ollama', body: unknown) {
    const recorder = recordingFetch(body);
    const client = new OpenAI({
      apiKey: 'test-key',
      fetch: recorder.fetch,
      maxRetries: 0,
    });
    return {
      ...recorder,
      llm: createOpenAiProvider({
        kind,
        model: 'm',
        maxTokens: 4000,
        timeoutMs: 1000,
        client,
      }),
    };
  }

  it('uses max_completion_tokens for OpenAI and max_tokens for Ollama', async () => {
    const openai = provider('openai', completion('{"results":[]}'));
    await openai.llm.complete(request);
    expect(openai.sent[0]).toMatchObject({
      max_completion_tokens: 4000,
      response_format: { type: 'json_schema' },
    });
    const ollama = provider('ollama', completion('{"results":[]}'));
    await ollama.llm.complete(request);
    expect(ollama.sent[0]).toMatchObject({ max_tokens: 4000 });
  });

  it('reports unknown usage when the server omits it', async () => {
    const { llm } = provider('ollama', completion('{"results":[]}', false));
    expect((await llm.complete(request)).usage).toBeNull();
  });
});

describe('resolveLlm', () => {
  const base = {
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    REDIS_URL: 'redis://localhost:6379',
  };

  it.each([
    [{ LLM_PROVIDER: 'ollama' }, 'LLM_MODEL is not set'],
    [{ LLM_PROVIDER: 'anthropic' }, 'ANTHROPIC_API_KEY is not set'],
    [
      { LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k' },
      'Set LLM_PRICE_INPUT_PER_MTOK',
    ],
    [
      { LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'k', LLM_MODEL: 'm' },
      'Set LLM_PRICE_INPUT_PER_MTOK',
    ],
  ])('stays off when incomplete: %o', (env, reason) => {
    const resolved = resolveLlm(loadConfig({ ...base, ...env }));
    expect(resolved.status).toBe('disabled');
    expect(resolved.status === 'disabled' && resolved.reason).toContain(reason);
  });

  it('defaults Anthropic to Claude Sonnet 5.5 with configured prices', () => {
    const resolved = resolveLlm(
      loadConfig({
        ...base,
        LLM_PROVIDER: 'anthropic',
        ANTHROPIC_API_KEY: 'k',
        LLM_PRICE_INPUT_PER_MTOK: '2',
        LLM_PRICE_OUTPUT_PER_MTOK: '10',
      }),
    );
    expect(resolved).toMatchObject({
      status: 'ready',
      setup: {
        priceInputPerMtok: 2,
        priceOutputPerMtok: 10,
        provider: { model: 'claude-sonnet-5-5' },
      },
    });
  });

  it('prices Ollama at zero', () => {
    const resolved = resolveLlm(loadConfig({ ...base, LLM_MODEL: 'llama' }));
    expect(resolved).toMatchObject({
      status: 'ready',
      setup: { priceInputPerMtok: 0, priceOutputPerMtok: 0 },
    });
  });
});
