import 'server-only';

import { projectIdSchema } from '../schemas.ts';
import type { ProjectChoice } from '../types.ts';
import { projectChoice } from './projectChoice.ts';

export async function projectById(
  workspaceId: string,
  requested: string | undefined,
): Promise<ProjectChoice | null> {
  const choice = await projectChoice(workspaceId);
  if (requested === undefined) return choice;
  const id = projectIdSchema.safeParse(requested);
  if (!id.success) return null;
  const project = choice.all.find((candidate) => candidate.id === id.data);
  if (project === undefined) return null;
  return { all: choice.all, current: project };
}
