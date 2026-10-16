import { configSchema, type Config } from '@openlisten/core';

import type { InstanceField, InstanceFieldSpec } from '../types.ts';

export function instanceFields(
  fields: readonly InstanceFieldSpec[],
  stored: Partial<Record<keyof Config, string>>,
): InstanceField[] {
  return fields.map(({ key, label, unit }) => {
    const fallback = configSchema.shape[key].safeParse(undefined);
    return {
      key,
      label,
      help: unit,
      value: stored[key] ?? '',
      inherited:
        fallback.success && fallback.data !== undefined
          ? String(fallback.data)
          : '',
    };
  });
}
