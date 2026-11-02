'use client';

import Link from 'next/link';
import { useActionState } from 'react';

import { Button } from '../../components/ui/button.tsx';
import { Input } from '../../components/ui/input.tsx';
import { Label } from '../../components/ui/label.tsx';
import {
  ACCOUNT_INITIAL_STATE,
  FORGOT_COPY,
  LOGIN_PATH,
} from '../../lib/constants.ts';
import type { ForgotFormProps } from '../../lib/types.ts';
import { requestReset } from './requestReset.ts';

export function ForgotForm({ rules, byEmail }: ForgotFormProps) {
  const [state, action, pending] = useActionState(
    requestReset,
    ACCOUNT_INITIAL_STATE,
  );
  if (!byEmail || state.completed)
    return (
      <div className="reset-result">
        <h1 className="account-title">
          {state.completed ? 'Check your email' : 'Reset your password'}
        </h1>
        <p className="account-lead" role="status">
          {state.completed ? FORGOT_COPY.sent : FORGOT_COPY.noEmail}
        </p>
        <Button asChild className="reset-return">
          <Link href={LOGIN_PATH}>Back to sign in</Link>
        </Button>
      </div>
    );
  return (
    <form action={action} aria-busy={pending}>
      <h1 className="account-title">Reset your password</h1>
      <p className="account-lead">
        Enter your account email and we’ll send you a link to choose a new
        password.
      </p>
      <div className="account-fields">
        <div className="account-field">
          <Label htmlFor="email">Email address</Label>
          <Input
            id="email"
            name="email"
            type="email"
            placeholder="you@company.com"
            autoComplete="username"
            maxLength={rules.emailMax}
            required
            aria-invalid={state.error !== null}
            aria-describedby={state.error === null ? undefined : 'forgot-error'}
            className="account-input"
          />
        </div>
      </div>
      {state.error === null ? null : (
        <p id="forgot-error" role="alert" className="account-error">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="account-submit">
        {pending ? 'Sending…' : 'Send reset link'}
      </Button>
      <Link href={LOGIN_PATH} className="account-return">
        Back to sign in
      </Link>
    </form>
  );
}
