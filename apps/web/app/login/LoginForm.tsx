'use client';

import { useActionState, useState } from 'react';

import { PasswordField } from '../../components/accounts/PasswordField.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Input } from '../../components/ui/input.tsx';
import { Label } from '../../components/ui/label.tsx';
import type { AccountFormRules, LoginState } from '../../lib/types.ts';
import { login } from './login.ts';

const initialState: LoginState = { error: null };

export function LoginForm({ rules }: { rules: AccountFormRules }) {
  const [state, action, pending] = useActionState(login, initialState);
  const [email, setEmail] = useState('');
  return (
    <form action={action} aria-busy={pending}>
      <h1 className="account-title">Sign in to your instance</h1>
      <p className="account-lead">Use your email and password.</p>
      <div className="account-fields">
        <div className="account-field">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            name="email"
            type="email"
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
        Ask whoever runs this instance for a reset link.
      </p>
    </form>
  );
}
