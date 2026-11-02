import { ROUTE_ACTIVITY } from '../constants.ts';
import { mentionAge } from '../feed/mentionAge.ts';

export function routeActivity(
  lastSentAt: Date | null,
  checked: number,
  now: Date,
): string {
  if (lastSentAt !== null)
    return ROUTE_ACTIVITY.sent(mentionAge(lastSentAt, now));
  return checked === 0 ? ROUTE_ACTIVITY.waiting : ROUTE_ACTIVITY.none(checked);
}
