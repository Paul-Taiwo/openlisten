import { EMPTY_ROUTE, ROUTE_KINDS } from '../constants.ts';
import type { RouteDraft, SavedRoute } from '../types.ts';

export function routeDraft(saved: SavedRoute): RouteDraft {
  return {
    ...EMPTY_ROUTE,
    kind:
      ROUTE_KINDS.find((kind) => kind.value === saved.kind)?.value ??
      EMPTY_ROUTE.kind,
    name: saved.name ?? '',
    label: saved.label ?? '',
    minRelevance: saved.minRelevance === null ? '' : String(saved.minRelevance),
    source: saved.source ?? '',
    briefs: saved.briefs,
  };
}
