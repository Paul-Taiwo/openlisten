import { EMPTY_ROUTE } from '../constants.ts';
import type { RouteDraft } from '../types.ts';

export function routeStarted(route: RouteDraft): boolean {
  return (
    JSON.stringify({ ...route, kind: EMPTY_ROUTE.kind }) !==
    JSON.stringify(EMPTY_ROUTE)
  );
}
