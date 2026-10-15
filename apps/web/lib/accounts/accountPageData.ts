import 'server-only';

import { projectChoice } from '../projects/projectChoice.ts';
import { serverDb } from '../server/serverDb.ts';
import { shellData } from '../shell/shellData.ts';
import type { ShellActor } from '../types.ts';
import { scopeWorkspace } from '../workspaces/scopeWorkspace.ts';

export async function accountPageData(actor: ShellActor, now: Date) {
  const choice = await scopeWorkspace(serverDb(), actor.userId, null);
  const shell =
    choice.status === 'ok'
      ? await shellData(
          { actor, workspace: choice.workspace, workspaces: choice.workspaces },
          await projectChoice(choice.workspace.id),
          now,
        )
      : await shellData({ actor, workspace: null, workspaces: [] }, null, now);
  return { email: shell.identity.email, shell };
}
