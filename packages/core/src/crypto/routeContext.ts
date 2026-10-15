import { BOUND_SECRET_VERSION, ROUTE_SECRET_PURPOSE } from '../constants.ts';

export function routeContext(workspaceId: string, routeId: string): string {
  return `${ROUTE_SECRET_PURPOSE}:${BOUND_SECRET_VERSION}:${workspaceId}:${routeId}`;
}
