import type { Project } from '@openlisten/core';

import { SUGGEST_DISCOVER_JOB } from '../constants.ts';
import type { ProjectJobRequest } from '../types.ts';
import { occurrenceIdentity } from '../project-jobs/occurrenceIdentity.ts';
import { suggestionDue } from './suggestionDue.ts';

export function planSuggestionJobs(
  project: Project,
  now: Date,
): ProjectJobRequest[] {
  return suggestionDue(project.suggestedAt, now)
    ? [
        {
          kind: 'suggest',
          identity: occurrenceIdentity('suggest', project.id),
          name: SUGGEST_DISCOVER_JOB,
          data: {},
        },
      ]
    : [];
}
