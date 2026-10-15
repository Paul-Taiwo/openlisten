import { ROUTE_KINDS, SOURCE_NAMES, SOURCE_TYPES } from '../constants.ts';
import type { LabelOption, SavedRoute } from '../types.ts';

export function routeSummary(
  route: SavedRoute,
  labels: LabelOption[],
): { title: string; detail: string } {
  const kind =
    ROUTE_KINDS.find((option) => option.value === route.kind)?.label ??
    route.kind;
  const label =
    route.label === null
      ? 'All labels'
      : (labels.find((option) => option.id === route.label)?.name ??
        route.label);
  const source = SOURCE_TYPES.find((type) => type === route.source);
  return {
    title: route.name === null ? kind : `${kind} · ${route.name}`,
    detail: [
      label,
      `relevance ≥ ${String(route.minRelevance ?? 0)}`,
      source === undefined ? 'all sources' : SOURCE_NAMES[source],
      route.kind === 'linear'
        ? 'mention issues only'
        : `daily briefs ${route.briefs ? 'on' : 'off'}`,
    ].join(' · '),
  };
}
