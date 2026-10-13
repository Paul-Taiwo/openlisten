import type { PendingRow } from '../types.ts';

export function chunkByProject(rows: PendingRow[], size: number): string[][] {
  const byProject = new Map<string, string[]>();
  for (const row of rows) {
    byProject.set(row.projectId, [
      ...(byProject.get(row.projectId) ?? []),
      row.id,
    ]);
  }
  const chunks: string[][] = [];
  for (const ids of byProject.values()) {
    for (let index = 0; index < ids.length; index += size) {
      chunks.push(ids.slice(index, index + size));
    }
  }
  return chunks;
}
