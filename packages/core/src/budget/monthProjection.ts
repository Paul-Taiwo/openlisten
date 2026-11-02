import { nextMonthStart } from './nextMonthStart.ts';

export function monthProjection(spentUsd: number, now: Date): number {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const end = nextMonthStart(now).getTime();
  const elapsed = now.getTime() - start;
  return elapsed === 0 ? spentUsd : (spentUsd * (end - start)) / elapsed;
}
