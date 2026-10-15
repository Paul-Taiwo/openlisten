import type { Project } from '@openlisten/core';

import { HANDLE_PREFIX } from '../constants.ts';

export function trackedTerms(
  project: Pick<Project, 'keywords' | 'negativeKeywords' | 'founderHandles'>,
): string[] {
  return [
    ...project.keywords,
    ...project.negativeKeywords,
    ...project.founderHandles.map((handle) => `${HANDLE_PREFIX}${handle}`),
  ];
}
