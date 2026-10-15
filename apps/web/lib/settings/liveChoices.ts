import { KEYWORD_CHOICES_MAX, NOT_LISTENED_GROUPS } from '../constants.ts';
import type { KeywordChoice, KeywordColumns, SuggestionRow } from '../types.ts';
import { activeTerms } from './activeTerms.ts';

export function liveChoices(
  columns: KeywordColumns,
  rows: SuggestionRow[],
): KeywordChoice[] {
  const accepted = new Map(
    rows
      .filter((row) => row.status === 'accepted')
      .map((row) => [row.term.toLowerCase(), row]),
  );
  const active = [...activeTerms(columns)].map(([key, entry]) => {
    const row = accepted.get(key);
    const describes =
      row !== undefined &&
      entry.group !== 'negative' &&
      entry.group !== 'founder' &&
      !NOT_LISTENED_GROUPS.includes(row.group);
    return {
      term: entry.term,
      group: describes ? row.group : entry.group,
      position: describes ? row.position : null,
      kept: true,
    };
  });
  const listed = new Set(active.map((choice) => choice.term.toLowerCase()));
  const dismissed = rows
    .filter(
      (row) =>
        row.status === 'dismissed' && !listed.has(row.term.toLowerCase()),
    )
    .map((row) => ({
      term: row.term,
      group: row.group,
      position: row.position,
      kept: false,
    }));
  return [
    ...active,
    ...dismissed.slice(0, Math.max(0, KEYWORD_CHOICES_MAX - active.length)),
  ];
}
