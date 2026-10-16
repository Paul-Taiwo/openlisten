import 'server-only';

import { loadPacks, operatorConfig, type RegionPack } from '@openlisten/core';

import { serverDb } from './serverDb.ts';

const loaded = new Map<string, Promise<RegionPack[]>>();

export async function serverPacks(): Promise<RegionPack[]> {
  const instance = await operatorConfig(serverDb(), process.env);
  if (instance.status !== 'ok') return [];
  const codes = instance.config.REGION_PACKS;
  const key = codes.join(',');
  const cached = loaded.get(key);
  if (cached !== undefined) return cached;
  const packs = loadPacks(codes);
  loaded.set(key, packs);
  return packs;
}
