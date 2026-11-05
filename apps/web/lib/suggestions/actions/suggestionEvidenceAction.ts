'use server';

import { schema } from '@openlisten/core';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';

import { authorizedScope } from '../../auth/authorizedScope.ts';
import { EVIDENCE_EXCERPT_CHARS } from '../../constants.ts';
import { feedUrl } from '../../feed/feedUrl.ts';
import { projectIdSchema, suggestionIdSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { EvidenceOutcome } from '../../types.ts';

const { keywordSuggestions, mentions, projects } = schema;

export async function suggestionEvidenceAction(
  projectId: string,
  suggestionId: string,
): Promise<EvidenceOutcome> {
  const context = await authorizedScope(['read'], { projectId });
  if (context === null) return { status: 'missing' };
  const project = projectIdSchema.safeParse(projectId);
  const suggestion = suggestionIdSchema.safeParse(suggestionId);
  if (!project.success || !suggestion.success) return { status: 'missing' };
  const [live] = await serverDb()
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, context.workspaceId),
        eq(projects.id, project.data),
        eq(projects.draft, false),
        isNull(projects.deletedAt),
      ),
    );
  if (live === undefined) return { status: 'missing' };
  const [row] = await serverDb()
    .select({ evidence: keywordSuggestions.evidence })
    .from(keywordSuggestions)
    .where(
      and(
        eq(keywordSuggestions.id, suggestion.data),
        eq(keywordSuggestions.projectId, project.data),
      ),
    );
  if (row === undefined) return { status: 'missing' };
  const ids = row.evidence ?? [];
  const found =
    ids.length === 0
      ? []
      : await serverDb()
          .select()
          .from(mentions)
          .where(
            and(
              eq(mentions.projectId, project.data),
              inArray(mentions.id, ids),
            ),
          )
          .orderBy(desc(mentions.createdAt));
  return {
    status: 'ok',
    mentions: found.map((mention) => ({
      id: mention.id,
      author: mention.author,
      sourceType: mention.sourceType,
      createdAt: mention.createdAt.toISOString(),
      excerpt: mention.text.slice(0, EVIDENCE_EXCERPT_CHARS),
      href: feedUrl({
        project: project.data,
        status: 'all',
        mention: mention.id,
      }),
    })),
  };
}
