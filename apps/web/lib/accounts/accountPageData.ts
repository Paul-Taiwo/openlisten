import 'server-only';

import { schema } from '@openlisten/core';
import { and, asc, eq } from 'drizzle-orm';

import { selectedProjectId } from '../projects/selectedProjectId.ts';
import { serverDb } from '../server/serverDb.ts';
import { shellData } from '../shell/shellData.ts';

const { memberships, projects, users, workspaces } = schema;

export async function accountPageData(userId: string, now: Date) {
  const db = serverDb();
  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId));
  if (user === undefined) throw new Error('Account unavailable');
  const all = await db
    .select({ id: projects.id, name: projects.name, packs: projects.packs })
    .from(projects)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, projects.workspaceId),
        eq(memberships.userId, userId),
      ),
    )
    .innerJoin(
      workspaces,
      and(
        eq(workspaces.id, projects.workspaceId),
        eq(workspaces.status, 'active'),
      ),
    )
    .where(eq(projects.draft, false))
    .orderBy(asc(projects.name));
  const selected = await selectedProjectId();
  const current =
    all.find((project) => project.id === selected) ?? all[0] ?? null;
  return { email: user.email, shell: await shellData({ all, current }, now) };
}
