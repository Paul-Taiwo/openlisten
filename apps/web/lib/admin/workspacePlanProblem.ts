import { PLAN_NAMES, WORKSPACE_PLAN_COPY } from '../constants.ts';
import type { WorkspacePlanResult } from '../types.ts';

export function workspacePlanProblem(
  result: Exclude<WorkspacePlanResult, { status: 'ok' }>,
): string {
  if (result.status !== 'over-limit')
    return WORKSPACE_PLAN_COPY.problems[result.status];
  const name = PLAN_NAMES[result.plan];
  const { maxProjects, maxKeywords } = result.limits;
  return [
    result.projects > maxProjects
      ? WORKSPACE_PLAN_COPY.overProjects(name, result.projects, maxProjects)
      : null,
    result.keywords > maxKeywords
      ? WORKSPACE_PLAN_COPY.overKeywords(name, result.keywords, maxKeywords)
      : null,
  ]
    .filter((line) => line !== null)
    .join(' ');
}
