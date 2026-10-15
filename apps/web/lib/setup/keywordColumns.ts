import type { KeywordChoice, KeywordColumns } from '../types.ts';
import { handleTerm } from './handleTerm.ts';
import { isListeningTerm } from './isListeningTerm.ts';

export function keywordColumns(unique: KeywordChoice[]): KeywordColumns {
  const kept = unique.filter((choice) => choice.kept);
  return {
    keywords: unique.filter(isListeningTerm).map((choice) => choice.term),
    negativeKeywords: kept
      .filter((choice) => choice.group === 'negative')
      .map((choice) => choice.term),
    founderHandles: kept
      .filter((choice) => choice.group === 'founder')
      .map((choice) => handleTerm(choice.term))
      .filter((handle) => handle !== null),
  };
}
