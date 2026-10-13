import { NANOS_PER_MICRO } from '../constants.ts';
import { nanos } from './nanos.ts';

export function microsUp(usd: number): number {
  const micros = Math.ceil(nanos(usd) / NANOS_PER_MICRO);
  return usd > 0 ? Math.max(1, micros) : 0;
}
