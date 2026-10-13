import type { CoreLabel, LlmEffort, Sentiment } from '@openlisten/core';
import type Anthropic from '@anthropic-ai/sdk';
import type OpenAI from 'openai';
import type { z } from 'zod';

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export type LlmOutcome<T> =
  | { status: 'ok'; value: T; usage: LlmUsage | null }
  | { status: 'invalid' | 'refused'; usage: LlmUsage | null };

export interface LlmRequest<T> {
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  schemaName: string;
}

export interface LlmProvider {
  model: string;
  billedCallsPerRequest: number;
  complete<T>(request: LlmRequest<T>): Promise<LlmOutcome<T>>;
}

export interface AnthropicOptions {
  apiKey: string;
  model: string;
  effort: LlmEffort;
  maxTokens: number;
  timeoutMs: number;
  client?: Anthropic;
  fetch?: typeof globalThis.fetch;
}

export interface OpenAiOptions {
  kind: 'openai' | 'ollama';
  model: string;
  maxTokens: number;
  timeoutMs: number;
  apiKey?: string;
  baseURL?: string;
  client?: OpenAI;
  fetch?: typeof globalThis.fetch;
}

export interface ClassifierPack {
  id: string;
  labels: { id: string; parent: CoreLabel; description: string }[];
  classifier_examples: { text: string; label: string; sentiment: Sentiment }[];
}

export interface ClassifyInput {
  project: { name: string; description: string };
  packs: ClassifierPack[];
  mentions: { id: string; sourceType: string; text: string }[];
}

export interface Classification {
  relevance: number;
  label: string;
  parentLabel: CoreLabel;
  sentiment: Sentiment;
  summary: string;
}

export interface ClassifyBatchResult {
  classifications: Map<string, Classification>;
  unclassified: string[];
  usage: LlmUsage | null;
  refused: boolean;
}

export interface LlmSetup {
  provider: LlmProvider;
  priceInputPerMtok: number;
  priceOutputPerMtok: number;
}

export type ResolvedLlm =
  { status: 'ready'; setup: LlmSetup } | { status: 'disabled'; reason: string };
