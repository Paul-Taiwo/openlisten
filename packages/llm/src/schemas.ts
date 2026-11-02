import {
  BRIEF_MAX_ACTIONS,
  KEYWORD_GROUPS,
  SENTIMENTS,
} from '@openlisten/core';
import { z } from 'zod';

import {
  BRIEF_LINK_PATTERN,
  JEV_RELEVANCE_LEVELS,
  KEYWORD_SUGGESTIONS_MAX,
  KEYWORD_TERM_PATTERN,
  KEYWORD_TERM_MAX_LENGTH,
  DISCOVERED_TERMS_MAX,
  DISCOVERY_KIND_NAMES,
  DISCOVERY_REFS_MAX,
  SUMMARY_MAX_LENGTH,
} from './constants.ts';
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

const briefLineSchema = summaryTextSchema.refine(
  (line) => !BRIEF_LINK_PATTERN.test(line),
  'must not contain a link, domain or handle',
);

export const briefDraftSchema = z.object({
  overview: briefLineSchema,
  groups: z.array(z.object({ label: z.string(), summary: briefLineSchema })),
  actions: z
    .array(z.object({ ref: z.string(), reason: briefLineSchema }))
    .max(BRIEF_MAX_ACTIONS),
});

export const keywordTermSchema = z
  .string()
  .trim()
  .min(1)
  .max(KEYWORD_TERM_MAX_LENGTH)
  .regex(KEYWORD_TERM_PATTERN);

export const keywordDraftSchema = z.object({
  suggestions: z
    .array(z.object({ term: keywordTermSchema, group: z.enum(KEYWORD_GROUPS) }))
    .max(KEYWORD_SUGGESTIONS_MAX),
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

export const discoveryDraftSchema = z.object({
  suggestions: z
    .array(
      z.object({
        term: keywordTermSchema,
        kind: z.enum(DISCOVERY_KIND_NAMES),
        refs: z.array(z.string()).min(1).max(DISCOVERY_REFS_MAX),
      }),
    )
    .max(DISCOVERED_TERMS_MAX),
});
