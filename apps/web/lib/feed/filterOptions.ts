import {
  ANY_FILTER,
  MIN_RELEVANCE_OPTIONS,
  SOURCE_NAMES,
  SOURCE_TYPES,
} from '../constants.ts';
import type { FilterOptions, LabelOption } from '../types.ts';

export function filterOptions(
  labels: LabelOption[],
  defaultMin: number,
): FilterOptions {
  return {
    label: [
      { value: ANY_FILTER, name: 'All labels' },
      ...labels.map((label) => ({ value: label.id, name: label.name })),
    ],
    source: [
      { value: ANY_FILTER, name: 'All sources' },
      ...SOURCE_TYPES.map((type) => ({
        value: type,
        name: SOURCE_NAMES[type],
      })),
    ],
    relevance: [
      { value: '0', name: 'All relevance' },
      ...[...new Set([defaultMin, ...MIN_RELEVANCE_OPTIONS])]
        .filter((min) => min > 0)
        .sort((a, b) => a - b)
        .map((min) => ({
          value: String(min),
          name: `At least ${String(min)}`,
        })),
    ],
  };
}
