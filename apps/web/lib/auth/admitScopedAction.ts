import 'server-only';

import type { Capability } from '@openlisten/core';
import type { z } from 'zod';

import type { ScopeTarget, ScopedActionAdmission } from '../types.ts';
import { actionScope } from './actionScope.ts';

export async function admitScopedAction<Schema extends z.ZodType>(
  capabilities: Capability[],
  target: ScopeTarget,
  schema: Schema,
  input: unknown,
): Promise<ScopedActionAdmission<z.infer<Schema>>> {
  const context = await actionScope(capabilities, target);
  if (context === null) return { status: 'refused' };
  const parsed = schema.safeParse(input);
  return parsed.success
    ? { status: 'admitted', context, input: parsed.data }
    : { status: 'invalid' };
}
