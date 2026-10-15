import { ROUTE_KINDS } from '../constants.ts';
import type { SavedRoute } from '../types.ts';

export function routeSummary(route: SavedRoute): {
  title: string;
  detail: string;
} {
  const kind =
    ROUTE_KINDS.find((option) => option.value === route.kind)?.label ??
    route.kind;
  const parts = [
    `Relevance ≥ ${String(route.minRelevance ?? 0)}`,
    route.label === null ? null : `label ${route.label}`,
    route.source === null ? null : `source ${route.source}`,
    route.kind === 'linear'
      ? null
      : `daily briefs ${route.briefs ? 'on' : 'off'}`,
  ].filter((part) => part !== null);
  return {
    title: route.name === null ? kind : `${kind} · ${route.name}`,
    detail: parts.join('; '),
  };
}
