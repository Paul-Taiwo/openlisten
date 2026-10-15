import type { Project } from '@openlisten/core';

import { keywordColumns } from '../setup/keywordColumns.ts';
import { uniqueChoices } from '../setup/uniqueChoices.ts';
import type { ProjectChangeFields } from '../types.ts';

export function proposedProject(
  project: Project,
  change: ProjectChangeFields,
): Project {
  switch (change.kind) {
    case 'product':
      return { ...project, ...change.product };
    case 'keywords':
      return { ...project, ...keywordColumns(uniqueChoices(change.choices)) };
    case 'region':
      return { ...project, packs: change.packs };
  }
}
