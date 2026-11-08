'use client';

import Link from 'next/link';
import { useActionState } from 'react';

import { PasswordField } from '../../components/accounts/PasswordField.tsx';
import { Button } from '../../components/ui/button.tsx';
import { ACCOUNT_INITIAL_STATE, LOGIN_PATH } from '../../lib/constants.ts';
import type { AccountFormRules } from '../../lib/types.ts';
import { changePassword } from './changePassword.ts';

export function AccountPasswordForm({ rules }: { rules: AccountFormRules }) {
  const [state, action, pending] = useActionState(
    changePassword,
    ACCOUNT_INITIAL_STATE,
  );
  if (state.completed)
    return (
      <div role="status">
        <p>
          Password changed. Your MCP tokens no longer work. Sign in again with
          your new password.
        </p>
        <Link href={LOGIN_PATH} className="account-return">
          Sign in
        </Link>
      </div>
    );
  return (
    <form action={action} aria-busy={pending} className="max-w-[360px]">
      <h2 className="settings-heading">Change password</h2>
      <div className="account-fields">
        <PasswordField
          name="currentPassword"
          maxLength={rules.passwordMax}
          label="Current password"
          autoComplete="current-password"
          invalid={state.error !== null}
          describedBy={
            state.error === null ? undefined : 'account-password-error'
          }
        />
        <PasswordField
          name="password"
          maxLength={rules.passwordMax}
          label="New password"
          minLength={rules.passwordMin}
          help={`Use at least ${String(rules.passwordMin)} characters.`}
        />
      </div>
      {state.error === null ? null : (
        <p id="account-password-error" role="alert" className="account-error">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="account-action">
        {pending ? 'Changing password…' : 'Change password'}
      </Button>
    </form>
  );
}
