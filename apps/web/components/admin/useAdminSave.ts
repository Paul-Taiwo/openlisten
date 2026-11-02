import { useRouter } from 'next/navigation';
import { useReducer } from 'react';

import { usePasswordConfirm } from '../../hooks/auth/usePasswordConfirm.ts';
import { adminSaveReducer } from '../../lib/admin/adminSaveReducer.ts';
import { saveAdminAction } from '../../lib/admin/saveAdminAction.ts';
import { ADMIN_SAVE_REASON } from '../../lib/constants.ts';
import type { AdminForm, AdminOutcome } from '../../lib/types.ts';

export function useAdminSave(revision: number) {
  const router = useRouter();
  const passwordConfirm = usePasswordConfirm();
  const [state, dispatch] = useReducer(adminSaveReducer, {
    outcome: null,
    proposal: null,
    pending: false,
  });
  const save = (form: AdminForm, acknowledged: boolean, action = 'Save') => {
    if (state.pending) return;
    void passwordConfirm.run({
      askFirst: true,
      reason: ADMIN_SAVE_REASON,
      action,
      attempt: async (password) => {
        dispatch({ type: 'submit', form });
        const outcome = await saveAdminAction(
          form,
          password,
          revision,
          acknowledged,
        ).catch((): AdminOutcome => ({ status: 'failed' }));
        dispatch({ type: 'result', outcome });
        if (outcome.status === 'password') return 'password';
        if (outcome.status === 'ok') router.refresh();
        return 'done';
      },
    });
  };
  const { outcome, proposal, pending } = state;
  return {
    dialog: passwordConfirm.dialog,
    outcome,
    pending,
    save,
    invalid: outcome?.status === 'invalid' ? outcome.keys : [],
    confirm: () => {
      if (proposal !== null) save(proposal, true);
    },
    edited: () => {
      dispatch({ type: 'edited' });
    },
    dismiss: () => {
      dispatch({ type: 'dismiss' });
    },
  };
}
