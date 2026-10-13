import { z } from 'zod';

import { buildPrompt } from './buildPrompt.ts';
import { buildSystemPrompt } from './buildSystemPrompt.ts';
import { classificationSchema } from '../schemas.ts';
import type { ClassifyInput } from '../types.ts';

export function estimateInputBytes(input: ClassifyInput): number {
  return (
    Buffer.byteLength(buildSystemPrompt(input.project, input.packs)) +
    Buffer.byteLength(buildPrompt(input.mentions)) +
    Buffer.byteLength(
      JSON.stringify(z.toJSONSchema(classificationSchema(input.packs))),
    )
  );
}
