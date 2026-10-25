import 'server-only';

import type { Capability } from '@openlisten/core';
import type { z } from 'zod';

import type { ScopeTarget, ScopedActionAdmission } from '../types.ts';
import { actionOrigin } from './actionOrigin.ts';
import { actionScope } from './actionScope.ts';

export async function admitDerivedAction<Schema extends z.ZodType>(
  capabilitiesFor: (input: z.infer<Schema>) => Capability[],
  targetFor: (input: z.infer<Schema>) => ScopeTarget,
  schema: Schema,
  input: unknown,
): Promise<ScopedActionAdmission<z.infer<Schema>>> {
  if (!(await actionOrigin())) return { status: 'refused' };
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' };
  const context = await actionScope(
    capabilitiesFor(parsed.data),
    targetFor(parsed.data),
  );
  return context === null
    ? { status: 'refused' }
    : { status: 'admitted', context, input: parsed.data };
}
