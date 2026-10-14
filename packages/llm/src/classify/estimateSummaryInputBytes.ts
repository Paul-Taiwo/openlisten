import { z } from 'zod';

import { summariesSchema } from '../schemas.ts';
import type { SummarizeInput } from '../types.ts';
import { buildPrompt } from './buildPrompt.ts';
import { buildSummarySystemPrompt } from './buildSummarySystemPrompt.ts';

export function estimateSummaryInputBytes(input: SummarizeInput): number {
  return (
    Buffer.byteLength(buildSummarySystemPrompt(input.project)) +
    Buffer.byteLength(buildPrompt(input.mentions)) +
    Buffer.byteLength(JSON.stringify(z.toJSONSchema(summariesSchema)))
  );
}
