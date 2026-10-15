import 'server-only';

import { getSpend, schema } from '@openlisten/core';
import { and, count, eq } from 'drizzle-orm';

import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverPacks } from '../server/serverPacks.ts';
import type {
  ProjectChoice,
  ShellData,
  ShellIdentity,
  ShellScope,
} from '../types.ts';

const { keywordSuggestions, sources, users } = schema;

export async function shellData(
  scope: ShellScope,
  choice: ProjectChoice | null,
  now: Date,
): Promise<ShellData> {
  const db = serverDb();
  const capUsd = serverConfig().X_MONTHLY_CAP_USD;
  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, scope.actor.userId));
  if (user === undefined) throw new Error('Account unavailable');
  const identity: ShellIdentity = {
    email: user.email,
    operator: scope.actor.operator,
    workspace: scope.workspace,
    workspaces: scope.workspaces,
  };
  const list =
    choice === null ? [] : choice.all.map(({ id, name }) => ({ id, name }));
  const current = choice === null ? null : choice.current;
  if (current === null) {
    return {
      identity,
      projects: list,
      project: null,
      packNames: [],
      spentUsd: 0,
      capUsd,
      sourceCount: 0,
      suggestionCount: 0,
    };
  }
  const [spend, [listening], packs, [pending]] = await Promise.all([
    getSpend(db, current.id, 'x', now, capUsd),
    db
      .select({ total: count() })
      .from(sources)
      .where(and(eq(sources.projectId, current.id), eq(sources.enabled, true))),
    serverPacks(),
    db
      .select({ total: count() })
      .from(keywordSuggestions)
      .where(
        and(
          eq(keywordSuggestions.projectId, current.id),
          eq(keywordSuggestions.status, 'pending'),
        ),
      ),
  ]);
  return {
    identity,
    projects: list,
    project: { id: current.id, name: current.name },
    packNames: packs
      .filter((pack) => current.packs.includes(pack.id))
      .map((pack) => pack.name),
    spentUsd: spend.spentUsd,
    capUsd: spend.capUsd,
    sourceCount: listening === undefined ? 0 : listening.total,
    suggestionCount: pending === undefined ? 0 : pending.total,
  };
}
