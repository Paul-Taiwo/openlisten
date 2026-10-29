'use client';

import Link from 'next/link';
import { useActionState } from 'react';

import { PasswordField } from '../../components/accounts/PasswordField.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Input } from '../../components/ui/input.tsx';
import { Label } from '../../components/ui/label.tsx';
import {
  ACCOUNT_INITIAL_STATE,
  LOGIN_PATH,
  RECOVER_COPY,
  SETUP_CODE_PASTE_SPACE,
} from '../../lib/constants.ts';
import type { RecoverFormProps } from '../../lib/types.ts';
import { recoverAccount } from './recoverAccount.ts';

export function RecoverForm({ rules }: RecoverFormProps) {
  const [state, action, pending] = useActionState(
    recoverAccount,
    ACCOUNT_INITIAL_STATE,
  );
  if (state.completed)
    return (
      <div className="reset-result">
        <h1 className="account-title">{RECOVER_COPY.doneTitle}</h1>
        <p className="account-lead" role="status">
          {RECOVER_COPY.doneLead}
        </p>
        <Button asChild className="reset-return">
          <Link href={LOGIN_PATH}>{RECOVER_COPY.signIn}</Link>
        </Button>
      </div>
    );
  return (
    <form action={action} aria-busy={pending}>
      <h1 className="account-title">{RECOVER_COPY.title}</h1>
      <p className="account-lead">{RECOVER_COPY.lead}</p>
      <div className="account-fields">
        <PasswordField
          name="token"
          label={RECOVER_COPY.codeLabel}
          autoComplete="off"
          maxLength={rules.tokenLength + SETUP_CODE_PASTE_SPACE}
          invalid={state.error !== null}
          describedBy={state.error === null ? undefined : 'recover-error'}
        />
        <p className="text-xs leading-relaxed text-muted-foreground">
          {RECOVER_COPY.codeHelp}
        </p>
        <div className="account-field">
          <Label htmlFor="email">{RECOVER_COPY.emailLabel}</Label>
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
          label={RECOVER_COPY.passwordLabel}
          autoComplete="new-password"
          minLength={rules.passwordMin}
          help={RECOVER_COPY.passwordHelp(rules.passwordMin)}
        />
      </div>
      {state.error === null ? null : (
        <p id="recover-error" role="alert" className="account-error">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="account-submit">
        {pending ? RECOVER_COPY.pending : RECOVER_COPY.submit}
      </Button>
      <Link href={LOGIN_PATH} className="account-return">
        {RECOVER_COPY.back}
      </Link>
    </form>
  );
}
