import { FREE_SOURCES } from '../constants.ts';
import type { SourceType } from '../types.ts';

export function keyStatus(type: SourceType, ready: boolean): string {
  if (type === 'rss' || FREE_SOURCES.some((free) => free === type))
    return 'No key needed';
  return ready ? 'Key saved' : 'No key';
}
