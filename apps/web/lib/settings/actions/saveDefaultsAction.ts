'use server';

import { writeSettings, type Config } from '@openlisten/core';

import { actionOrigin } from '../../auth/actionOrigin.ts';
import { actionScope } from '../../auth/actionScope.ts';
import { recheckScope } from '../../auth/recheckScope.ts';
import { stepUpProof } from '../../auth/stepUpProof.ts';
import { CAP_DEFAULT_KEYS } from '../../constants.ts';
import { defaultsFormSchema, projectIdSchema } from '../../schemas.ts';
import { serverAccounts } from '../../server/serverAccounts.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type { DefaultsForm, DefaultsOutcome } from '../../types.ts';

function raises(before: Config | null, after: Config): boolean {
  return CAP_DEFAULT_KEYS.some(
    (key) => before === null || after[key] > before[key],
  );
}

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
  const proven = password === null ? null : await stepUpProof(password);
  const { db, workspaceId, state } = await settingsDb(context);
  if (state !== 'ready' && state !== 'routes-unreadable') return 'unreadable';
  return writeSettings(
    db,
    process.env,
    workspaceId,
    { set, clear, revision },
    new Date(),
    {
      authorize: (tx) => recheckScope(tx, context, ['manage-settings']),
      approve: async (tx, { before, after }) => {
        if (!(await recheckScope(tx, context, ['manage-settings'])))
          return false;
        if (!raises(before, after)) return true;
        return (
          proven !== null &&
          (await serverAccounts().stepUpHolds(
            proven.token,
            proven.proof,
            tx,
          )) !== null &&
          (await recheckScope(tx, context, ['manage-settings', 'spend']))
        );
      },
    },
  );
}
