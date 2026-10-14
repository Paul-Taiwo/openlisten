import 'server-only';

import { schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { serverDb } from '../server/serverDb.ts';

const { projects } = schema;

export async function firstDraftId(): Promise<string | null> {
  const [draft] = await serverDb()
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.draft, true))
    .limit(1);
  return draft === undefined ? null : draft.id;
}
