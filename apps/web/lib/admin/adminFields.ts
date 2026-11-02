import { configSchema, type Config } from '@openlisten/core';

import type { AdminField, AdminFieldSpec } from '../types.ts';

export function adminFields(
  fields: readonly AdminFieldSpec[],
  stored: Partial<Record<keyof Config, string>>,
): AdminField[] {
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
