import { CORE_LABELS, type CoreLabel } from '@openlisten/core';

import { CORE_LABEL_MEANINGS } from '../constants.ts';
import type { ClassifierPack } from '../types.ts';

export function labelTable(packs: ClassifierPack[]) {
  const parents = new Map<string, CoreLabel>(
    CORE_LABELS.map((label) => [label, label]),
  );
  const lines = CORE_LABELS.map(
    (label) => `- ${label}: ${CORE_LABEL_MEANINGS[label]}`,
  );
  for (const pack of packs) {
    for (const label of pack.labels) {
      if (parents.has(label.id)) continue;
      parents.set(label.id, label.parent);
      lines.push(
        `- ${label.id} (a kind of ${label.parent}, ${pack.id} pack): ${label.description}`,
      );
    }
  }
  return { parents, lines };
}
