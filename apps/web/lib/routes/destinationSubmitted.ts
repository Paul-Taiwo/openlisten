import type { RouteChangeFields } from '../types.ts';

export function destinationSubmitted(
  output: Extract<RouteChangeFields, { op: 'update' }>['output'],
): boolean {
  return Object.entries(output).some(
    ([field, value]) => field !== 'kind' && value !== '',
  );
}
