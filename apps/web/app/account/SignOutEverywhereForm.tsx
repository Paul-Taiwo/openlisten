'use client';

import { useActionState } from 'react';

import { Button } from '../../components/ui/button.tsx';
import { ACCOUNT_INITIAL_STATE } from '../../lib/constants.ts';
import { logoutEverywhere } from './logoutEverywhere.ts';

export function SignOutEverywhereForm() {
  const [state, action, pending] = useActionState(
    logoutEverywhere,
    ACCOUNT_INITIAL_STATE,
  );
  return (
    <form action={action} aria-busy={pending}>
      {state.error === null ? null : (
        <p role="alert" className="account-error">
          {state.error}
        </p>
      )}
      <Button
        type="submit"
        variant="outline"
        disabled={pending}
        className="account-action text-danger"
      >
        {pending ? 'Signing out…' : 'Sign out everywhere'}
      </Button>
    </form>
  );
}
