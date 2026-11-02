import { and, eq } from 'drizzle-orm';

import { mentions } from '../db/schema.ts';
import type { Db, DbTransaction, MentionState } from '../types.ts';
import { copyGroup } from './copyGroup.ts';

export async function setMentionState(
  db: Db | DbTransaction,
  projectId: string,
  mentionId: string,
  state: MentionState,
): Promise<number | null> {
  const [selected] = await db
    .select({ id: mentions.id, duplicateOf: mentions.duplicateOf })
    .from(mentions)
    .where(and(eq(mentions.id, mentionId), eq(mentions.projectId, projectId)));
  if (selected === undefined) return null;
  let originalId = selected.id;
  if (selected.duplicateOf !== null) originalId = selected.duplicateOf;
  const updated = await db
    .update(mentions)
    .set({ handled: state === 'handled', dismissed: state === 'dismissed' })
    .where(copyGroup(projectId, originalId))
    .returning({ id: mentions.id });
  return updated.length;
}
