'use server';

import { tenancyEnabled } from '@openlisten/core';
import { cookies } from 'next/headers';

import { actionOrigin } from '../auth/actionOrigin.ts';
import { currentActor } from '../auth/currentActor.ts';
import {
  HOME_PATH,
  PROJECT_COOKIE,
  WORKSPACE_TTL_SECONDS,
  WORKSPACE_COOKIE,
} from '../constants.ts';
import { workspaceIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import { memberWorkspaces } from './memberWorkspaces.ts';

export async function selectWorkspace(workspaceId: string): Promise<boolean> {
  if (!(await actionOrigin())) return false;
  const id = workspaceIdSchema.safeParse(workspaceId);
  if (!id.success) return false;
  const actor = await currentActor();
  if (actor === null || (!tenancyEnabled() && !actor.superAdmin)) return false;
  const all = await memberWorkspaces(serverDb(), actor.userId);
  if (!all.some((workspace) => workspace.id === id.data)) return false;
  const jar = await cookies();
  jar.set(WORKSPACE_COOKIE, id.data, {
    httpOnly: true,
    sameSite: 'lax',
    path: HOME_PATH,
    maxAge: WORKSPACE_TTL_SECONDS,
  });
  jar.delete(PROJECT_COOKIE);
  return true;
}
