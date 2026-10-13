import { SENTIMENTS } from '@openlisten/core';
import { z } from 'zod';

import { SUMMARY_MAX_LENGTH } from './constants.ts';
import { labelTable } from './classify/labelTable.ts';
import type { ClassifierPack } from './types.ts';

export function classificationSchema(packs: ClassifierPack[]) {
  const [firstLabel, ...otherLabels] = [...labelTable(packs).parents.keys()];
  if (firstLabel === undefined) throw new Error('No labels to classify with');
  return z.object({
    results: z.array(
      z.object({
        ref: z.string(),
        relevance: z.int().min(0).max(100),
        label: z.enum([firstLabel, ...otherLabels]),
        sentiment: z.enum(SENTIMENTS),
        summary: z
          .string()
          .trim()
          .min(1)
          .max(SUMMARY_MAX_LENGTH)
          .regex(/^[^\r\n]+$/),
      }),
    ),
  });
}
