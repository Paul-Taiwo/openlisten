import 'server-only';

import { schema, type DbTransaction } from '@openlisten/core';

import type { ProductFields } from '../types.ts';
import { firstDraftId } from './firstDraftId.ts';

const { projects } = schema;

export async function openDraft(
  tx: DbTransaction,
  workspaceId: string,
  product: ProductFields,
): Promise<string> {
  const existing = await firstDraftId(tx, workspaceId);
  if (existing !== null) return existing;
  const [created] = await tx
    .insert(projects)
    .values({
      ...product,
      workspaceId,
      draft: true,
    })
    .onConflictDoNothing()
    .returning({ id: projects.id });
  if (created !== undefined) return created.id;
  const raced = await firstDraftId(tx, workspaceId);
  if (raced === null) throw new Error('The setup draft could not be opened');
  return raced;
}
