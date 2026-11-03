import 'server-only';

import {
  authorizeWorkspace,
  touchWorkspace,
  type Capability,
} from '@openlisten/core';
import { notFound } from 'next/navigation';

import { serverDb } from '../server/serverDb.ts';
import type { PageScope } from '../types.ts';
import { scopeWorkspace } from '../workspaces/scopeWorkspace.ts';
import { requireActor } from './requireActor.ts';

export async function pageScope(
  capability: Capability,
  projectId: string | null = null,
): Promise<PageScope | null> {
  const actor = await requireActor();
  const db = serverDb();
  const choice = await scopeWorkspace(
    db,
    actor.userId,
    projectId === null ? null : { projectId },
  );
  if (choice.status === 'forbidden') notFound();
  if (choice.status === 'none') return null;
  const context = await authorizeWorkspace(
    db,
    actor,
    choice.workspace.id,
    capability,
    new Date(),
  );
  if (context === null) notFound();
  return {
    context,
    workspace: choice.workspace,
    workspaces: choice.workspaces,
    actor: { userId: actor.userId, superAdmin: actor.superAdmin },
    resumed: await touchWorkspace(db, choice.workspace.id, new Date()),
  };
}
