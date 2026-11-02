import { z } from 'zod';

import { briefDraftSchema } from '../schemas.ts';
import type { BriefInput } from '../types.ts';
import { buildBriefPrompt } from './buildBriefPrompt.ts';
import { buildBriefSystemPrompt } from './buildBriefSystemPrompt.ts';

export function estimateBriefInputBytes(input: BriefInput): number {
  return (
    Buffer.byteLength(buildBriefSystemPrompt(input.project)) +
    Buffer.byteLength(buildBriefPrompt(input.mentions)) +
    Buffer.byteLength(JSON.stringify(z.toJSONSchema(briefDraftSchema)))
  );
}
