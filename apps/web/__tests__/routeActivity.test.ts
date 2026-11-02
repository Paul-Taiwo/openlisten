import { describe, expect, it } from 'vitest';

import { ROUTE_ACTIVITY } from '../lib/constants.ts';
import { routeActivity } from '../lib/routes/routeActivity.ts';

const now = new Date('2026-11-02T22:00:00Z');

describe('routeActivity', () => {
  it('reports the last send when something was sent', () => {
    expect(routeActivity(new Date('2026-11-02T21:30:00Z'), 40, now)).toBe(
      ROUTE_ACTIVITY.sent('30m'),
    );
  });

  it('says how many new mentions were checked when nothing matched', () => {
    expect(routeActivity(null, 24, now)).toBe(ROUTE_ACTIVITY.none(24));
  });

  it('says it is waiting when no mention arrived since it was added', () => {
    expect(routeActivity(null, 0, now)).toBe(ROUTE_ACTIVITY.waiting);
  });
});
