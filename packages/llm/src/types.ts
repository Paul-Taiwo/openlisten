import type {
  Config,
  CoreLabel,
  KeywordGroup,
  LlmEffort,
  Sentiment,
} from '@openlisten/core';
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
  summary: string | null;
  labelConfidence: number | null;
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

export interface JevOptions {
  apiKey: string;
  model: string;
  timeoutMs: number;
  minLabelConfidence: number;
  fetch?: typeof globalThis.fetch;
}

export interface JevInput {
  project: { name: string; description: string };
  packs: ClassifierPack[];
  text: string;
}

export interface JevResult {
  classification: Classification;
  inputTokens: number;
}

export interface JevClassifier {
  model: string;
  classify(input: JevInput): Promise<JevResult>;
}

export interface JevSetup {
  classifier: JevClassifier;
  pricePerMtok: number;
  concurrency: number;
}

export type ResolvedJev =
  { status: 'ready'; setup: JevSetup } | { status: 'disabled'; reason: string };

export interface SummarizeInput {
  project: { name: string; description: string };
  mentions: { id: string; sourceType: string; text: string }[];
}

export interface SummarizeResult {
  summaries: Map<string, string>;
  usage: LlmUsage | null;
}

export interface SuggestInput {
  name: string;
  website: string | null;
  xHandle: string | null;
  description: string;
}

export interface KeywordSuggestion {
  term: string;
  group: KeywordGroup;
}

export interface SuggestResult {
  suggestions: KeywordSuggestion[] | null;
  usage: LlmUsage | null;
}

export interface DiscoveryInput {
  project: { name: string; description: string; keywords: string[] };
  posts: { id: string; text: string }[];
  maxTerms: number;
}

export interface DiscoveredTerm {
  term: string;
  group: KeywordGroup;
  evidence: string[];
}

export interface DiscoveryResult {
  terms: DiscoveredTerm[] | null;
  usage: LlmUsage | null;
}

export interface BriefInput {
  project: { name: string; description: string };
  mentions: { id: string; sourceType: string; label: string; text: string }[];
}

export interface BriefDraft {
  overview: string;
  groups: Map<string, string>;
  actions: { mentionId: string; reason: string }[];
}

export interface BriefResult {
  draft: BriefDraft | null;
  usage: LlmUsage | null;
}

export type JevConfig = Pick<
  Config,
  | 'TYPESAFE_API_KEY'
  | 'JEV_MODEL'
  | 'JEV_PRICE_PER_MTOK'
  | 'JEV_REQUEST_TIMEOUT_MS'
  | 'JEV_MIN_LABEL_CONFIDENCE'
  | 'JEV_CONCURRENCY'
>;

export type LlmCheck =
  { status: 'ok' | 'failed' } | { status: 'missing'; reason: string };
