'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';

import { PasswordField } from '../../components/accounts/PasswordField.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Input } from '../../components/ui/input.tsx';
import { Label } from '../../components/ui/label.tsx';
import {
  BOOTSTRAP_PATH,
  FORGOT_PATH,
  SETUP_COPY,
  SIGNUP_FORM_COPY,
  SIGNUP_PATH,
} from '../../lib/constants.ts';
import type { AccountFormRules, LoginState } from '../../lib/types.ts';
import { login } from './login.ts';

const initialState: LoginState = { error: null };

export function LoginForm({
  rules,
  setupPending,
  signupOpen,
}: {
  rules: AccountFormRules;
  setupPending: boolean;
  signupOpen: boolean;
}) {
  const [state, action, pending] = useActionState(login, initialState);
  const [email, setEmail] = useState('');
  return (
    <form action={action} aria-busy={pending}>
      <p className="signin-welcome">WELCOME BACK</p>
      <h1 className="account-title">Sign in to Openlisten.</h1>
      <p className="account-lead">Your workspace is ready when you are.</p>
      <div className="account-fields">
        <div className="account-field">
          <Label htmlFor="email">Email address</Label>
          <Input
            id="email"
            name="email"
            type="email"
            placeholder="you@company.com"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
            }}
            autoComplete="username"
            maxLength={rules.emailMax}
            required
            aria-invalid={state.error !== null}
            aria-describedby={state.error === null ? undefined : 'login-error'}
            className="account-input"
          />
        </div>
        <PasswordField
          name="password"
          maxLength={rules.passwordMax}
          label="Password"
          autoComplete="current-password"
          invalid={state.error !== null}
          describedBy={state.error === null ? undefined : 'login-error'}
        />
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        You stay signed in for {String(rules.sessionDays)} days.
      </p>
      {state.error === null ? null : (
        <p id="login-error" role="alert" className="account-error">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="account-submit">
        {pending ? 'Signing in…' : 'Sign in'}
      </Button>
      <p className="account-reset-help">
        <Link href={FORGOT_PATH} className="account-return">
          Forgot password?
        </Link>
      </p>
      {signupOpen && (
        <>
          <p className="account-reset-help">
            <strong className="block font-medium text-ink">
              {SIGNUP_FORM_COPY.loginPrompt}
            </strong>
            <Link href={SIGNUP_PATH} className="account-return">
              {SIGNUP_FORM_COPY.loginLink}
            </Link>
          </p>
          <p className="account-reset-help">
            <strong className="block font-medium text-ink">
              {SIGNUP_FORM_COPY.resendPrompt}
            </strong>
            <Link href={SIGNUP_PATH} className="account-return">
              {SIGNUP_FORM_COPY.resendLink}
            </Link>
          </p>
        </>
      )}
      {setupPending && (
        <p className="account-reset-help">
          <strong className="block font-medium text-ink">
            {SETUP_COPY.signInPrompt}
          </strong>
          <Link href={BOOTSTRAP_PATH} className="account-return">
            {SETUP_COPY.signInLink}
          </Link>
        </p>
      )}
    </form>
  );
}
