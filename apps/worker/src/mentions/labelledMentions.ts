import type { LabelledRow, Unlabelled } from '../types.ts';

export function labelledMentions<T extends Unlabelled>(
  rows: T[],
): LabelledRow<T>[] {
  return rows.flatMap(({ label, parentLabel, sentiment, relevance, ...row }) =>
    label === null ||
    parentLabel === null ||
    sentiment === null ||
    relevance === null
      ? []
      : [{ ...row, label, parentLabel, sentiment, relevance }],
  );
}
