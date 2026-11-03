'use client';

import type { VerifyEmailOutcome } from '@openlisten/core';
import Link from 'next/link';
import { useState, useTransition } from 'react';

import { PasswordField } from '../../components/accounts/PasswordField.tsx';
import { Button } from '../../components/ui/button.tsx';
import { useAccountLink } from '../../hooks/accounts/useAccountLink.ts';
import { LOGIN_PATH, SIGNUP_PATH, VERIFY_COPY } from '../../lib/constants.ts';
import type { AccountFormRules } from '../../lib/types.ts';
import { verifyEmail } from './verifyEmail.ts';

export function VerifyEmail({ rules }: { rules: AccountFormRules }) {
  const link = useAccountLink();
  const [result, setResult] = useState<VerifyEmailOutcome | 'failed' | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const done = result === 'ok' || result === 'already';
  if (link.loaded && link.token === null)
    return (
      <div>
        <h1 className="account-title">{VERIFY_COPY.missingTitle}</h1>
        <p className="account-lead" role="alert">
          {VERIFY_COPY.missing}
        </p>
        <Link href={SIGNUP_PATH} className="account-return">
          {VERIFY_COPY.signUp}
        </Link>
      </div>
    );
  if (done)
    return (
      <div>
        <h1 className="account-title">{VERIFY_COPY.doneTitle}</h1>
        <p className="account-lead" role="status">
          {VERIFY_COPY.results[result]}
        </p>
        <Link href={LOGIN_PATH} className="account-return">
          {VERIFY_COPY.signIn}
        </Link>
      </div>
    );
  return (
    <form
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        const { token } = link;
        if (token === null) return;
        const password = new FormData(event.currentTarget).get('password');
        startTransition(async () => {
          setResult(await verifyEmail(token, password));
        });
      }}
    >
      <h1 className="account-title">{VERIFY_COPY.title}</h1>
      <p className="account-lead">{VERIFY_COPY.lead}</p>
      <div className="account-fields">
        <PasswordField
          name="password"
          label="Password"
          autoComplete="new-password"
          minLength={rules.passwordMin}
          maxLength={rules.passwordMax}
          help={`Use at least ${String(rules.passwordMin)} characters.`}
          invalid={result !== null}
          describedBy={result === null ? undefined : 'verify-error'}
        />
      </div>
      {result === null ? null : (
        <p id="verify-error" role="alert" className="account-error">
          {VERIFY_COPY.results[result]}
        </p>
      )}
      <Button
        type="submit"
        disabled={pending || !link.loaded}
        className="account-submit"
      >
        {pending ? VERIFY_COPY.pending : VERIFY_COPY.submit}
      </Button>
    </form>
  );
}
