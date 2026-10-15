import 'server-only';

import type { Capability } from '@openlisten/core';
import { notFound } from 'next/navigation';

import { pageScope } from '../auth/pageScope.ts';
import type { PageProject } from '../types.ts';
import { projectById } from './projectById.ts';

export async function pageProject(
  capability: Capability,
  requested: string | undefined,
): Promise<PageProject | null> {
  const scope = await pageScope(capability, requested ?? null);
  if (scope === null) return null;
  const choice = await projectById(scope.workspace.id, requested);
  if (choice === null) notFound();
  return { scope, choice };
}
