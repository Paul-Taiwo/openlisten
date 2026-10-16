import { projectPacks, type RegionPack } from '@openlisten/core';

import type { PollContext } from '../types.ts';

export function searchInput(context: PollContext, packs: RegionPack[]) {
  return {
    cursor: context.source.cursor,
    keywords: context.project.keywords,
    negativeKeywords: context.project.negativeKeywords,
    packs: projectPacks(packs, context.project),
    signal: context.signal,
  };
}
