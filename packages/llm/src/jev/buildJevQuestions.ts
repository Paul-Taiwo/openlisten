import { CORE_LABELS } from '@openlisten/core';

import {
  CORE_LABEL_MEANINGS,
  JEV_RELEVANCE_LEVELS,
  JEV_SENTIMENT_CRITERIA,
  JEV_UNTRUSTED_NOTE,
} from '../constants.ts';
import type { ClassifierPack } from '../types.ts';

export function buildJevQuestions(packs: ClassifierPack[]) {
  const labels: Record<string, { what: string; kind_of?: string }> = {};
  for (const label of CORE_LABELS) {
    labels[label] = { what: CORE_LABEL_MEANINGS[label] };
  }
  labels.other = {
    what: `${CORE_LABEL_MEANINGS.other}, or not about the product at all`,
  };
  for (const pack of packs) {
    for (const label of pack.labels) {
      labels[label.id] ??= { what: label.description, kind_of: label.parent };
    }
  }
  return {
    label: {
      type: 'choice' as const,
      instructions: {
        question:
          'Which label best describes what `post` says about `product`? Prefer the most specific label.',
        note: JEV_UNTRUSTED_NOTE,
      },
      criteria: labels,
    },
    sentiment: {
      type: 'choice' as const,
      instructions: {
        question: 'What is the emotional tone of `post` towards `product`?',
        note: JEV_UNTRUSTED_NOTE,
      },
      criteria: JEV_SENTIMENT_CRITERIA,
    },
    relevance: {
      type: 'score' as const,
      instructions: {
        question: 'How relevant is `post` to the team that runs `product`?',
        note: JEV_UNTRUSTED_NOTE,
      },
      criteria: JEV_RELEVANCE_LEVELS,
    },
  };
}
