'use client';

import type { PlanId } from '@openlisten/core';
import { useRouter } from 'next/navigation';

import { usePasswordConfirm } from '../../hooks/auth/usePasswordConfirm.ts';
import {
  PLAN_NAMES,
  PLAN_OPTIONS,
  SELECT_CLASS,
  WORKSPACE_PLAN_COPY,
} from '../../lib/constants.ts';
import { setWorkspacePlanAction } from '../../lib/admin/actions/setWorkspacePlanAction.ts';
import { workspacePlanProblem } from '../../lib/admin/workspacePlanProblem.ts';
import type { WorkspacePlanResult } from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { useToast } from '../toast/useToast.ts';

export function WorkspacePlanSelect({
  workspace,
}: {
  workspace: { id: string; name: string; plan: PlanId };
}) {
  const router = useRouter();
  const toast = useToast();
  const confirm = usePasswordConfirm();
  return (
    <>
      <select
        aria-label={WORKSPACE_PLAN_COPY.label(workspace.name)}
        value={workspace.plan}
        disabled={confirm.dialog.pending}
        onChange={(event) => {
          const plan = event.target.value;
          void confirm.run({
            askFirst: true,
            reason: WORKSPACE_PLAN_COPY.reason,
            action: 'Change plan',
            attempt: async (password) => {
              const result = await setWorkspacePlanAction(
                { workspaceId: workspace.id, plan },
                password,
              ).catch((): WorkspacePlanResult => ({ status: 'failed' }));
              if (result.status === 'password') return 'password';
              if (result.status === 'ok') {
                toast(WORKSPACE_PLAN_COPY.saved, 'success');
                router.refresh();
              } else toast(workspacePlanProblem(result), 'error');
              return 'done';
            },
          });
        }}
        className={SELECT_CLASS}
      >
        {PLAN_OPTIONS.map((plan) => (
          <option key={plan} value={plan}>
            {PLAN_NAMES[plan]}
          </option>
        ))}
      </select>
      <PasswordConfirmDialog state={confirm.dialog} />
    </>
  );
}
