import { xHandleSchema, type RegionPack } from '@openlisten/core';
import { z } from 'zod';

export function founderHandles(
  projectHandles: string[],
  packs: RegionPack[],
): Set<string> {
  return new Set(
    [
      ...z.array(xHandleSchema).parse(projectHandles),
      ...packs.flatMap((pack) =>
        (pack.watchlists.founders ?? []).map((entry) => entry.handle),
      ),
    ].map((handle) => handle.toLowerCase()),
  );
}
