'use client';

import Link from 'next/link';
import { useActionState } from 'react';

import { PasswordField } from '../../components/accounts/PasswordField.tsx';
import { Button } from '../../components/ui/button.tsx';
import { useAccountLink } from '../../hooks/accounts/useAccountLink.ts';
import {
  ACCOUNT_INITIAL_STATE,
  FORGOT_PATH,
  LOGIN_PATH,
} from '../../lib/constants.ts';
import type { AccountFormRules } from '../../lib/types.ts';
import { resetPassword } from './resetPassword.ts';

export function ResetForm({ rules }: { rules: AccountFormRules }) {
  const [state, action, pending] = useActionState(
    resetPassword,
    ACCOUNT_INITIAL_STATE,
  );
  const link = useAccountLink();
  if (!link.loaded)
    return (
      <p role="status" className="account-lead">
        Loading reset link…
      </p>
    );
  const unavailable = link.token === null || state.unavailable === true;
  if (unavailable || state.completed)
    return (
      <div className="reset-result">
        <h1 className="account-title">
          {state.completed
            ? 'Password changed'
            : 'This reset link can’t be used'}
        </h1>
        <p className="account-lead" role="status">
          {state.completed
            ? 'Sign in again with your new password.'
            : 'It may have expired or already been used.'}
        </p>
        {state.completed ? null : (
          <p className="account-reset-help">
            <Link href={FORGOT_PATH} className="account-return">
              Get a new link
            </Link>
          </p>
        )}
        <Button asChild className="reset-return">
          <Link href={LOGIN_PATH}>Back to sign in</Link>
        </Button>
      </div>
    );
  return (
    <form action={action} aria-busy={pending}>
      <h1 className="account-title">Choose a new password</h1>
      <p className="account-lead">
        Changing your password signs you out of every browser. Your MCP tokens
        stop working too.
      </p>
      <input type="hidden" name="token" value={link.token ?? ''} />
      <div className="account-fields">
        <PasswordField
          name="password"
          maxLength={rules.passwordMax}
          label="New password"
          minLength={rules.passwordMin}
          help={`Use at least ${String(rules.passwordMin)} characters.`}
          invalid={state.error !== null}
          describedBy={state.error === null ? undefined : 'reset-error'}
        />
      </div>
      {state.error === null ? null : (
        <p id="reset-error" role="alert" className="account-error">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="account-submit">
        {pending ? 'Changing password…' : 'Change password'}
      </Button>
      <Link href={LOGIN_PATH} className="account-return">
        Back to sign in
      </Link>
    </form>
  );
}
