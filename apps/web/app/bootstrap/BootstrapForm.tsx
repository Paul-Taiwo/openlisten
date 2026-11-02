'use client';

import Link from 'next/link';
import { useActionState } from 'react';

import { PasswordField } from '../../components/accounts/PasswordField.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Input } from '../../components/ui/input.tsx';
import { Label } from '../../components/ui/label.tsx';
import { useAccountLink } from '../../hooks/accounts/useAccountLink.ts';
import {
  ACCOUNT_INITIAL_STATE,
  LOGIN_PATH,
  SETUP_CODE_PASTE_SPACE,
  SETUP_COPY,
} from '../../lib/constants.ts';
import type { AccountFormRules } from '../../lib/types.ts';
import { createAccount } from './createAccount.ts';

export function BootstrapForm({ rules }: { rules: AccountFormRules }) {
  const [state, action, pending] = useActionState(
    createAccount,
    ACCOUNT_INITIAL_STATE,
  );
  const link = useAccountLink();
  if (state.completed)
    return (
      <div>
        <h1 className="account-title">Your account is ready</h1>
        <p className="account-lead" role="status">
          Sign in to start using your workspace.
        </p>
        <Link href={LOGIN_PATH} className="account-return">
          Sign in
        </Link>
      </div>
    );
  return (
    <form action={action} aria-busy={pending}>
      <h1 className="account-title">{SETUP_COPY.title}</h1>
      <p className="account-lead">{SETUP_COPY.lead}</p>
      <div className="account-fields">
        <PasswordField
          key={link.token ?? 'manual'}
          name="token"
          label={SETUP_COPY.codeLabel}
          autoComplete="off"
          maxLength={rules.tokenLength + SETUP_CODE_PASTE_SPACE}
          defaultValue={link.token ?? ''}
          invalid={state.error !== null}
          describedBy={state.error === null ? undefined : 'bootstrap-error'}
        />
        <p className="text-xs leading-relaxed text-muted-foreground">
          {SETUP_COPY.codeHelp}
        </p>
        <div className="account-field">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            maxLength={rules.emailMax}
            required
            className="account-input"
          />
        </div>
        <PasswordField
          name="password"
          maxLength={rules.passwordMax}
          label="Password"
          minLength={rules.passwordMin}
          help={`Use at least ${String(rules.passwordMin)} characters.`}
        />
      </div>
      {state.error === null ? null : (
        <p id="bootstrap-error" role="alert" className="account-error">
          {state.error}
        </p>
      )}
      <Button
        type="submit"
        disabled={pending || !link.loaded}
        className="account-submit"
      >
        {pending ? SETUP_COPY.pending : SETUP_COPY.submit}
      </Button>
      <Link href={LOGIN_PATH} className="account-return">
        Back to sign in
      </Link>
    </form>
  );
}
