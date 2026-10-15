import type { Config, Project, RegionPack } from '@openlisten/core';
import { buildXQuery, xConfigFromEnv } from '@openlisten/sources';

import type { XQueryState } from '../types.ts';

export function xQuery(
  config: Config,
  project: Project,
  packs: RegionPack[],
): XQueryState {
  const xConfig = xConfigFromEnv(config, {
    projectId: project.id,
    ownHandle: project.xHandle ?? undefined,
  });
  if (xConfig === null) return { status: 'off' };
  try {
    return {
      status: 'ok',
      query: buildXQuery({
        config: xConfig,
        cursor: null,
        keywords: project.keywords,
        negativeKeywords: project.negativeKeywords,
        packs,
      }),
    };
  } catch {
    return { status: 'invalid' };
  }
}
