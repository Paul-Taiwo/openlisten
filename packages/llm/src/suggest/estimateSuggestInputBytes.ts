import { z } from 'zod';

import { keywordDraftSchema } from '../schemas.ts';
import type { SuggestInput } from '../types.ts';
import { buildSuggestPrompt } from './buildSuggestPrompt.ts';
import { buildSuggestSystemPrompt } from './buildSuggestSystemPrompt.ts';

export function estimateSuggestInputBytes(input: SuggestInput): number {
  return (
    Buffer.byteLength(buildSuggestSystemPrompt()) +
    Buffer.byteLength(buildSuggestPrompt(input)) +
    Buffer.byteLength(JSON.stringify(z.toJSONSchema(keywordDraftSchema)))
  );
}
