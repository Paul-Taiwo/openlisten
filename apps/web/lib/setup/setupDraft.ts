import 'server-only';

import { schema } from '@openlisten/core';
import { and, eq, isNull } from 'drizzle-orm';

import { projectIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { SetupDraft } from '../types.ts';

const { projects } = schema;

export async function setupDraft(
  workspaceId: string,
  requested: string | string[] | undefined,
): Promise<SetupDraft | null> {
  const id = projectIdSchema.safeParse(requested);
  if (!id.success) return null;
  const [draft] = await serverDb()
    .select({
      id: projects.id,
      name: projects.name,
      website: projects.website,
      description: projects.description,
      xHandle: projects.xHandle,
      packs: projects.packs,
      keywords: projects.keywords,
    })
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, workspaceId),
        eq(projects.id, id.data),
        eq(projects.draft, true),
        isNull(projects.deletedAt),
      ),
    );
  return draft ?? null;
}
