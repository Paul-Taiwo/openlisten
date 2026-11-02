import type { Redis } from 'ioredis';

import { RESERVE_OCCURRENCE_SCRIPT } from '../constants.ts';
import { reservationSchema } from '../schemas.ts';
import type { Reservation } from '../types.ts';

export async function reserveOccurrence(
  redis: Redis,
  key: string,
  identity: string,
  occurrenceId: string,
  limit: number,
): Promise<Reservation> {
  return reservationSchema.parse(
    await redis.eval(
      RESERVE_OCCURRENCE_SCRIPT,
      1,
      key,
      identity,
      occurrenceId,
      limit,
    ),
  );
}
