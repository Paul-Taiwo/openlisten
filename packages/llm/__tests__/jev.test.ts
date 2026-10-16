import { loadConfig } from '@openlisten/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createJevClassifier } from '../src/jev/createJevClassifier.ts';
import { resolveJev } from '../src/jev/resolveJev.ts';
import { LlmRejectedError } from '../src/providers/llmRejectedError.ts';
import type { ClassifierPack } from '../src/types.ts';

const ngPack: ClassifierPack = {
  id: 'ng',
  labels: [
    {
      id: 'double_debit',
      parent: 'complaint',
      description: 'Customer says they were charged twice for one transaction',
    },
  ],
  classifier_examples: [],
};
const project = { name: 'Zuripay', description: 'A payments app' };

function jevAnswer(label: string, labelConfidence: number, relevance: number) {
  return {
    model: 'jev-1.13.0',
    answers: {
      label: {
        type: 'choice',
        choice: label,
        confidence: labelConfidence,
        probabilities: { [label]: labelConfidence },
      },
      sentiment: {
        type: 'choice',
        choice: 'angry',
        confidence: 0.9,
        probabilities: { angry: 0.9 },
      },
      relevance: {
        type: 'score',
        score: relevance,
        confidence: 0.8,
        legend: {},
        probabilities: {},
      },
    },
    usage: { input_tokens: 1040, output_tokens: 0 },
  };
}

function serve(body: unknown, status = 200) {
  const sent: Record<string, unknown>[] = [];
  const fetch = (...args: [string | URL | Request, RequestInit?]) => {
    const [, init] = args;
    sent.push(
      z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.string().parse(init?.body))),
    );
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  const classifier = createJevClassifier({
    apiKey: 'test-key',
    model: 'jev-1.13.0',
    timeoutMs: 1000,
    minLabelConfidence: 0.6,
    fetch,
  });
  return { classifier, sent };
}

describe('Jev classifier', () => {
  it('sends the pinned model, the post as state and the pack labels with their parent', async () => {
    const { classifier, sent } = serve(jevAnswer('double_debit', 0.95, 4));
    await classifier.classify({
      project,
      packs: [ngPack],
      text: 'una debit me twice',
    });
    expect(sent[0]).toMatchObject({
      model: 'jev-1.13.0',
      state: { product: project, post: 'una debit me twice' },
      questions: {
        label: {
          type: 'choice',
          criteria: {
            complaint: { what: expect.any(String) as string },
            double_debit: { kind_of: 'complaint' },
          },
        },
        sentiment: { type: 'choice' },
        relevance: { type: 'score' },
      },
    });
  });

  it('maps a confident pack label and rescales relevance to 0-100', async () => {
    const { classifier } = serve(jevAnswer('double_debit', 0.95, 3));
    const result = await classifier.classify({
      project,
      packs: [ngPack],
      text: 'x',
    });
    expect(result).toEqual({
      classification: {
        label: 'double_debit',
        parentLabel: 'complaint',
        labelConfidence: 0.95,
        sentiment: 'angry',
        relevance: 75,
        summary: null,
      },
      inputTokens: 1040,
    });
  });

  it('falls back to the parent when a pack label is uncertain', async () => {
    const { classifier } = serve(jevAnswer('double_debit', 0.52, 3));
    const { classification } = await classifier.classify({
      project,
      packs: [ngPack],
      text: 'x',
    });
    expect(classification).toMatchObject({
      label: 'complaint',
      parentLabel: 'complaint',
      labelConfidence: 0.52,
    });
  });

  it('keeps an uncertain core label and records the confidence', async () => {
    const { classifier } = serve(jevAnswer('question', 0.52, 2));
    const { classification } = await classifier.classify({
      project,
      packs: [ngPack],
      text: 'x',
    });
    expect(classification).toMatchObject({
      label: 'question',
      labelConfidence: 0.52,
    });
  });

  it('turns a 401 into a definitive rejection', async () => {
    const { classifier } = serve({ detail: 'bad key' }, 401);
    await expect(
      classifier.classify({ project, packs: [], text: 'x' }),
    ).rejects.toBeInstanceOf(LlmRejectedError);
  });

  it('rejects an answer outside the requested options', async () => {
    const { classifier } = serve(jevAnswer('made_up', 0.9, 2));
    await expect(
      classifier.classify({ project, packs: [], text: 'x' }),
    ).rejects.toThrow('outside the requested options');
  });
});

describe('resolveJev', () => {
  const refuseFetch = () => Promise.reject(new Error('no network in tests'));
  const base = {
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    REDIS_URL: 'redis://localhost:6379',
  };

  it('stays off without a TypeSafe key', () => {
    expect(resolveJev(loadConfig(base), refuseFetch)).toEqual({
      status: 'disabled',
      reason: 'TYPESAFE_API_KEY is not set',
    });
  });

  it('pins the configured model and price', () => {
    expect(
      resolveJev(loadConfig({ ...base, TYPESAFE_API_KEY: 'k' }), refuseFetch),
    ).toMatchObject({
      status: 'ready',
      setup: {
        pricePerMtok: 0.042,
        concurrency: 5,
        classifier: { model: 'jev-1.13.0' },
      },
    });
  });
});

describe('Jev response validation', () => {
  it.each([
    { field: 'confidence', confidence: 7, score: 3, tokens: 1040 },
    { field: 'score', confidence: 0.9, score: 40, tokens: 1040 },
    { field: 'usage', confidence: 0.9, score: 3, tokens: -10 },
  ])(
    'rejects an out-of-range $field in a 200 response',
    async ({ confidence, score, tokens }) => {
      const body = jevAnswer('complaint', confidence, score);
      body.usage.input_tokens = tokens;
      const { classifier } = serve(body);
      await expect(
        classifier.classify({ project, packs: [], text: 'x' }),
      ).rejects.toThrow('outside the requested options');
    },
  );
});
