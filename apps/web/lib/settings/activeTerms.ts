import { HANDLE_PREFIX, MANUAL_KEYWORD_GROUP } from '../constants.ts';
import type { KeywordColumns, TermEntry } from '../types.ts';

export function activeTerms(columns: KeywordColumns): Map<string, TermEntry> {
  const entries: TermEntry[] = [
    ...columns.keywords.map((term) => ({ term, group: MANUAL_KEYWORD_GROUP })),
    ...columns.negativeKeywords.map((term) => ({
      term,
      group: 'negative' as const,
    })),
    ...columns.founderHandles.map((handle) => ({
      term: `${HANDLE_PREFIX}${handle}`,
      group: 'founder' as const,
    })),
  ];
  const terms = new Map<string, TermEntry>();
  for (const entry of entries)
    if (!terms.has(entry.term.toLowerCase()))
      terms.set(entry.term.toLowerCase(), entry);
  return terms;
}
