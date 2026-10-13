import { MICROS_PER_USD, NANOS_PER_MICRO } from '../constants.ts';

export function nanos(usd: number): number {
  if (!Number.isFinite(usd) || usd < 0) {
    throw new RangeError('Budget amounts must be finite and not negative');
  }
  return Math.round(usd * MICROS_PER_USD * NANOS_PER_MICRO);
}
