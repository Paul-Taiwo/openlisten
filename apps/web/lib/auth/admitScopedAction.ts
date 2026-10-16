import 'server-only';

import type { Capability } from '@openlisten/core';
import type { z } from 'zod';

import type { AdmittedAction, ScopeTarget } from '../types.ts';
import { actionScope } from './actionScope.ts';

export async function admitScopedAction<Schema extends z.ZodType>(
  capabilities: Capability[],
  target: ScopeTarget,
  schema: Schema,
  input: unknown,
): Promise<AdmittedAction<z.infer<Schema>> | null> {
  const context = await actionScope(capabilities, target);
  if (context === null) return null;
  const parsed = schema.safeParse(input);
  return parsed.success ? { context, input: parsed.data } : null;
}
