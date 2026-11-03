import 'server-only';

import {
  authorizeWorkspace,
  touchWorkspace,
  type Capability,
  type WorkspaceContext,
} from '@openlisten/core';

import { serverDb } from '../server/serverDb.ts';
import type { ActionContext, ScopeTarget } from '../types.ts';
import { scopeWorkspace } from '../workspaces/scopeWorkspace.ts';
import { actionOrigin } from './actionOrigin.ts';
import { currentActor } from './currentActor.ts';

export async function authorizedScope(
  capabilities: Capability[],
  target: ScopeTarget,
): Promise<ActionContext | null> {
  if (!(await actionOrigin())) return null;
  const actor = await currentActor();
  if (actor === null) return null;
  const db = serverDb();
  const choice = await scopeWorkspace(db, actor.userId, target);
  if (choice.status !== 'ok') return null;
  const now = new Date();
  const contexts = await Promise.all(
    capabilities.map((capability) =>
      authorizeWorkspace(db, actor, choice.workspace.id, capability, now),
    ),
  );
  const granted = contexts.filter(
    (context): context is WorkspaceContext => context !== null,
  );
  const [first] = granted;
  if (first === undefined || granted.length !== capabilities.length)
    return null;
  await touchWorkspace(db, choice.workspace.id, now);
  return { ...first, capabilities };
}
