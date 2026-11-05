import 'server-only';

import { schema } from '@openlisten/core';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import { currentActor } from '../../auth/currentActor.ts';
import { serverDb } from '../../server/serverDb.ts';

const { memberships, mentions, projects, routes, sources, users, workspaces } =
  schema;

export async function getAccountExport(now: Date) {
  return serverDb().transaction(
    async (db) => {
      const actor = await currentActor(db);
      if (actor === null) return null;
      const { userId } = actor;
      const [account] = await db
        .select({
          email: users.email,
          createdAt: users.createdAt,
          emailVerifiedAt: users.emailVerifiedAt,
          passwordChangedAt: users.passwordChangedAt,
        })
        .from(users)
        .where(eq(users.id, userId));
      const joined = await db
        .select({
          id: workspaces.id,
          name: workspaces.name,
          plan: workspaces.plan,
          role: memberships.role,
          joinedAt: memberships.createdAt,
        })
        .from(memberships)
        .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
        .where(
          and(eq(memberships.userId, userId), eq(workspaces.status, 'active')),
        )
        .orderBy(asc(workspaces.name));
      const owned = joined.filter((row) => row.role === 'owner');
      const ownedProjects =
        owned.length === 0
          ? []
          : await db
              .select({
                id: projects.id,
                workspaceId: projects.workspaceId,
                name: projects.name,
                website: projects.website,
                description: projects.description,
                xHandle: projects.xHandle,
                packs: projects.packs,
                keywords: projects.keywords,
                negativeKeywords: projects.negativeKeywords,
                founderHandles: projects.founderHandles,
                draft: projects.draft,
                sample: projects.sample,
              })
              .from(projects)
              .where(
                and(
                  inArray(
                    projects.workspaceId,
                    owned.map(({ id }) => id),
                  ),
                  isNull(projects.deletedAt),
                ),
              )
              .orderBy(asc(projects.name));
      const projectIds = ownedProjects.map(({ id }) => id);
      const [projectSources, projectRoutes, projectMentions] =
        projectIds.length === 0
          ? [[], [], []]
          : [
              await db
                .select({
                  projectId: sources.projectId,
                  type: sources.type,
                  enabled: sources.enabled,
                })
                .from(sources)
                .where(inArray(sources.projectId, projectIds)),
              await db
                .select({
                  projectId: routes.projectId,
                  name: routes.name,
                  outputType: routes.outputType,
                  match: routes.match,
                  briefs: routes.briefs,
                })
                .from(routes)
                .where(inArray(routes.projectId, projectIds)),
              await db
                .select({
                  projectId: mentions.projectId,
                  sourceType: mentions.sourceType,
                  url: mentions.url,
                  author: mentions.author,
                  text: mentions.text,
                  createdAt: mentions.createdAt,
                  foundAt: mentions.foundAt,
                  matchedKeywords: mentions.matchedKeywords,
                  relevance: mentions.relevance,
                  label: mentions.label,
                  sentiment: mentions.sentiment,
                  summary: mentions.summary,
                  handled: mentions.handled,
                  dismissed: mentions.dismissed,
                })
                .from(mentions)
                .where(inArray(mentions.projectId, projectIds))
                .orderBy(asc(mentions.foundAt)),
            ];
      const byProject = <T extends { projectId: string }>(
        rows: T[],
        id: string,
      ) => rows.filter((row) => row.projectId === id);
      return {
        exportedAt: now.toISOString(),
        account,
        memberships: joined.map(({ name, role, joinedAt }) => ({
          workspace: name,
          role,
          joinedAt,
        })),
        workspaces: owned.map((workspace) => ({
          id: workspace.id,
          name: workspace.name,
          plan: workspace.plan,
          projects: ownedProjects
            .filter((project) => project.workspaceId === workspace.id)
            .map((project) => ({
              ...project,
              sources: byProject(projectSources, project.id),
              destinations: byProject(projectRoutes, project.id),
              mentions: byProject(projectMentions, project.id),
            })),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
