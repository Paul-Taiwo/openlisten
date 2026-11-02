import { useRouter } from 'next/navigation';
import { useReducer, useState, useTransition } from 'react';

import { adminSaveReducer } from '../../lib/admin/adminSaveReducer.ts';
import { saveAdminAction } from '../../lib/admin/saveAdminAction.ts';
import type { AdminForm, AdminOutcome } from '../../lib/types.ts';

export function useAdminSave(revision: number) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [state, dispatch] = useReducer(adminSaveReducer, {
    outcome: null,
    proposal: null,
    pending: false,
  });
  const [, startTransition] = useTransition();
  const save = (form: AdminForm, acknowledged: boolean) => {
    if (state.pending) return;
    dispatch({ type: 'submit', form });
    startTransition(async () => {
      const outcome = await saveAdminAction(
        form,
        password,
        revision,
        acknowledged,
      ).catch((): AdminOutcome => ({ status: 'failed' }));
      dispatch({ type: 'result', outcome });
      if (outcome.status !== 'ok') return;
      setPassword('');
      router.refresh();
    });
  };
  const { outcome, proposal, pending } = state;
  return {
    password,
    setPassword,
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
