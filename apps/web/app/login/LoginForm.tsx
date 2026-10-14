'use client';

import { useActionState, useState } from 'react';

import { Icon } from '../../components/Icon.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Input } from '../../components/ui/input.tsx';
import { Label } from '../../components/ui/label.tsx';
import { SESSION_TTL_DAYS } from '../../lib/constants.ts';
import type { LoginState } from '../../lib/types.ts';
import { login } from './login.ts';

const initialState: LoginState = { error: null };

export function LoginForm() {
  const [state, action, pending] = useActionState(login, initialState);
  const [revealed, setRevealed] = useState(false);
  return (
    <form action={action}>
      <h1 className="mb-2.5 text-xl font-semibold">Sign in to your instance</h1>
      <p className="leading-[1.6] text-muted-foreground">
        Enter the admin password set by your operator.
      </p>
      <div className="mt-6 mb-4 grid gap-[7px]">
        <Label htmlFor="password" className="leading-normal font-medium">
          Admin password
        </Label>
        <div className="flex items-center gap-3">
          <Input
            id="password"
            name="password"
            type={revealed ? 'text' : 'password'}
            placeholder="Enter password"
            autoComplete="current-password"
            required
            aria-invalid={state.error !== null}
            aria-describedby="password-help"
            className="h-[37.5px] bg-(--field-surface) px-3 py-2 text-sm max-sm:h-11 max-sm:text-[length:var(--text-input-mobile)] dark:bg-(--field-surface)"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={revealed ? 'Hide password' : 'Show password'}
            aria-pressed={revealed}
            onClick={() => {
              setRevealed(!revealed);
            }}
            className="h-[34px] w-8 bg-surface max-sm:h-11 max-sm:w-10 dark:border-line dark:bg-surface"
          >
            <Icon name="key" className="size-[18px]" />
          </Button>
        </div>
        {state.error === null ? (
          <p id="password-help" className="mt-1 text-xs text-muted-foreground">
            You stay signed in on this browser for {String(SESSION_TTL_DAYS)}{' '}
            days.
          </p>
        ) : (
          <p
            id="password-help"
            role="alert"
            className="mt-1 text-xs text-danger"
          >
            {state.error}
          </p>
        )}
      </div>
      <Button
        type="submit"
        disabled={pending}
        className="h-8 w-full border border-transparent max-sm:h-11"
      >
        Sign in
      </Button>
    </form>
  );
}
