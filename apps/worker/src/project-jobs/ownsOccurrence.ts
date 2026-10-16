import type { Redis } from 'ioredis';

import { OCCURRENCE_SEPARATOR } from '../constants.ts';

export async function ownsOccurrence(
  redis: Redis,
  key: string,
  identity: string,
  occurrenceId: string,
): Promise<boolean> {
  const held = await redis.hget(key, identity);
  return held?.split(OCCURRENCE_SEPARATOR)[0] === occurrenceId;
}
