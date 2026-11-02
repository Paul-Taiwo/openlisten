import { xHandleSchema } from '@openlisten/core';

import { HANDLE_PREFIX } from '../constants.ts';

export function handleTerm(term: string): string | null {
  if (!term.startsWith(HANDLE_PREFIX)) return null;
  const handle = xHandleSchema.safeParse(term.slice(HANDLE_PREFIX.length));
  return handle.success ? handle.data : null;
}
