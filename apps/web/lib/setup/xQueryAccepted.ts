import type { Config, Project, RegionPack } from '@openlisten/core';
import { buildXQuery, xConfigFromEnv } from '@openlisten/sources';

export function xQueryAccepted(
  config: Config,
  project: Project,
  packs: RegionPack[],
): boolean {
  const xConfig = xConfigFromEnv(config, {
    projectId: project.id,
    ownHandle: project.xHandle ?? undefined,
  });
  if (xConfig === null) return true;
  try {
    buildXQuery({
      config: xConfig,
      cursor: null,
      keywords: project.keywords,
      negativeKeywords: project.negativeKeywords,
      packs,
    });
    return true;
  } catch {
    return false;
  }
}
