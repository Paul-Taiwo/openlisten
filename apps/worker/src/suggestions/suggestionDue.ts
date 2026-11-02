import { SUGGEST_INTERVAL_DAYS } from '@openlisten/core';

import { MS_PER_DAY } from '../constants.ts';

export function suggestionDue(suggestedAt: Date | null, now: Date): boolean {
  return (
    suggestedAt === null ||
    now.getTime() - suggestedAt.getTime() >= SUGGEST_INTERVAL_DAYS * MS_PER_DAY
  );
}
