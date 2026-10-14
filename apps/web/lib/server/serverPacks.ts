import 'server-only';

import { loadPacks, type RegionPack } from '@openlisten/core';

import { serverConfig } from './serverConfig.ts';

let packs: Promise<RegionPack[]> | undefined;

export function serverPacks(): Promise<RegionPack[]> {
  packs ??= loadPacks(serverConfig().REGION_PACKS);
  return packs;
}
