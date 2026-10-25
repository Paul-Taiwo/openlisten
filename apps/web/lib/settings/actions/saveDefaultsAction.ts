'use server';

import { writeSettings } from '@openlisten/core';

import { actionOrigin } from '../../auth/actionOrigin.ts';
import { actionScope } from '../../auth/actionScope.ts';
import { authorizeChange } from '../../auth/authorizeChange.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import { defaultsFormSchema, projectIdSchema } from '../../schemas.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type { DefaultsForm, DefaultsOutcome } from '../../types.ts';
import { settingsChangeKind } from '../settingsChangeKind.ts';
import { settingsAskPassword } from '../settingsAskPassword.ts';

export async function saveDefaultsAction(
  projectId: string,
  form: DefaultsForm,
): Promise<DefaultsOutcome> {
  if (!(await actionOrigin())) return 'failed';
  const parsed = defaultsFormSchema.safeParse(form);
  const id = projectIdSchema.safeParse(projectId);
  if (!parsed.success || !id.success) return 'invalid';
  const context = await actionScope(['manage-settings'], {
    projectId: id.data,
  });
  if (context === null) return 'failed';
  const { set, clear, revision, password } = parsed.data;
  const { db, workspaceId, state } = await settingsDb(context);
  if (state !== 'ready' && state !== 'routes-unreadable') return 'unreadable';
  const gate = await stepUpGate(
    context,
    (await settingsAskPassword(db, workspaceId, { set, clear }))
      ? password
      : null,
  );
  const refused = { failed: false };
  const outcome = await writeSettings(
    db,
    process.env,
    workspaceId,
    { set, clear, revision },
    new Date(),
    {
      authorize: (tx) => gate.live(tx, ['manage-settings']),
      approve: async (tx, transition) => {
        const kind = settingsChangeKind(transition, { set, clear });
        const authorized = await authorizeChange(
          gate,
          tx,
          kind === 'raise' ? ['manage-settings', 'spend'] : ['manage-settings'],
          kind !== 'routine',
        );
        refused.failed = authorized === 'failed';
        return authorized === 'ok';
      },
    },
  );
  return refused.failed ? 'failed' : outcome;
}
