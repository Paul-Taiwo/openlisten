import type { RawMention } from '@openlisten/core';
import type { z } from 'zod';

export interface FetchInput<Config, Pack, Budget> {
  config: Config;
  cursor: string | null;
  keywords: string[];
  negativeKeywords: string[];
  packs: Pack[];
  budget?: Budget;
}

export interface FetchResult {
  mentions: RawMention[];
  nextCursor: string | null;
  costUsd: number;
}

export interface SourceAdapter<Config, Pack = unknown, Budget = unknown> {
  type: string;
  configSchema: z.ZodType<Config>;
  fetchSince(input: FetchInput<Config, Pack, Budget>): Promise<FetchResult>;
}
