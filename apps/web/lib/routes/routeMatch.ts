import type { RouteDraft, RouteMatchDraft } from '../types.ts';

export function routeMatch(route: RouteDraft): RouteMatchDraft {
  return {
    ...(route.label === '' ? {} : { label: route.label }),
    ...(route.source === '' ? {} : { source: route.source }),
    ...(route.minRelevance.trim() === ''
      ? {}
      : { minRelevance: Number(route.minRelevance) }),
  };
}
