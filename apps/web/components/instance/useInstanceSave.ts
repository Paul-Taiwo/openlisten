import { useRouter } from 'next/navigation';
import { useReducer, useState, useTransition } from 'react';

import { instanceSaveReducer } from '../../lib/instance/instanceSaveReducer.ts';
import { saveInstanceAction } from '../../lib/instance/saveInstanceAction.ts';
import type { InstanceForm, InstanceOutcome } from '../../lib/types.ts';

export function useInstanceSave(revision: number) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [state, dispatch] = useReducer(instanceSaveReducer, {
    outcome: null,
    proposal: null,
    pending: false,
  });
  const [, startTransition] = useTransition();
  const save = (form: InstanceForm, acknowledged: boolean) => {
    if (state.pending) return;
    dispatch({ type: 'submit', form });
    startTransition(async () => {
      const outcome = await saveInstanceAction(
        form,
        password,
        revision,
        acknowledged,
      ).catch((): InstanceOutcome => ({ status: 'failed' }));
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
