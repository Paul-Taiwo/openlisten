import { z } from 'zod';

import { discoveryDraftSchema } from '../schemas.ts';
import type { DiscoveryInput } from '../types.ts';
import { buildDiscoveryPrompt } from './buildDiscoveryPrompt.ts';
import { buildDiscoverySystemPrompt } from './buildDiscoverySystemPrompt.ts';

export function estimateDiscoveryInputBytes(input: DiscoveryInput): number {
  return (
    Buffer.byteLength(
      buildDiscoverySystemPrompt(input.project, input.maxTerms),
    ) +
    Buffer.byteLength(buildDiscoveryPrompt(input.posts)) +
    Buffer.byteLength(JSON.stringify(z.toJSONSchema(discoveryDraftSchema)))
  );
}
