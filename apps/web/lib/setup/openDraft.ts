import 'server-only';

import { schema, soleWorkspace } from '@openlisten/core';

import { serverDb } from '../server/serverDb.ts';
import type { ProductFields } from '../types.ts';
import { firstDraftId } from './firstDraftId.ts';

const { projects } = schema;

export async function openDraft(product: ProductFields): Promise<string> {
  const existing = await firstDraftId();
  if (existing !== null) return existing;
  const [created] = await serverDb()
    .insert(projects)
    .values({
      ...product,
      workspaceId: await soleWorkspace(serverDb()),
      draft: true,
    })
    .onConflictDoNothing()
    .returning({ id: projects.id });
  if (created !== undefined) return created.id;
  const raced = await firstDraftId();
  if (raced === null) throw new Error('The setup draft could not be opened');
  return raced;
}
