import { SENTIMENTS } from '@openlisten/core';
import { z } from 'zod';

import { JEV_RELEVANCE_LEVELS, SUMMARY_MAX_LENGTH } from './constants.ts';
import { labelTable } from './classify/labelTable.ts';
import type { ClassifierPack } from './types.ts';

export const summaryTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(SUMMARY_MAX_LENGTH)
  .regex(/^[^\r\n]+$/);

export const summariesSchema = z.object({
  results: z.array(z.object({ ref: z.string(), summary: summaryTextSchema })),
});

function labelEnum(packs: ClassifierPack[]) {
  const [firstLabel, ...otherLabels] = [...labelTable(packs).parents.keys()];
  if (firstLabel === undefined) throw new Error('No labels to classify with');
  return z.enum([firstLabel, ...otherLabels]);
}

export function classificationSchema(packs: ClassifierPack[]) {
  return z.object({
    results: z.array(
      z.object({
        ref: z.string(),
        relevance: z.int().min(0).max(100),
        label: labelEnum(packs),
        sentiment: z.enum(SENTIMENTS),
        summary: summaryTextSchema,
      }),
    ),
  });
}

export function jevResponseSchema(packs: ClassifierPack[]) {
  const confidence = z.number().min(0).max(1);
  return z.object({
    answers: z.object({
      label: z.object({
        type: z.literal('choice'),
        choice: labelEnum(packs),
        confidence,
      }),
      sentiment: z.object({
        type: z.literal('choice'),
        choice: z.enum(SENTIMENTS),
        confidence,
      }),
      relevance: z.object({
        type: z.literal('score'),
        score: z
          .number()
          .min(0)
          .max(JEV_RELEVANCE_LEVELS.length - 1),
      }),
    }),
    usage: z.object({ input_tokens: z.int().nonnegative() }),
  });
}
