import 'server-only';

import { loadPacks, adminConfig, type RegionPack } from '@openlisten/core';

import { serverDb } from './serverDb.ts';

const loaded = new Map<string, Promise<RegionPack[]>>();

export async function serverPacks(): Promise<RegionPack[]> {
  const adminConfigState = await adminConfig(serverDb(), process.env);
  if (adminConfigState.status !== 'ok') return [];
  const codes = adminConfigState.config.REGION_PACKS;
  const key = codes.join(',');
  const cached = loaded.get(key);
  if (cached !== undefined) return cached;
  const packs = loadPacks(codes);
  loaded.set(key, packs);
  return packs;
}
