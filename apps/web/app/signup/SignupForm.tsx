'use client';

import Link from 'next/link';
import { useActionState } from 'react';

import { Button } from '../../components/ui/button.tsx';
import { Input } from '../../components/ui/input.tsx';
import { Label } from '../../components/ui/label.tsx';
import {
  CHECKBOX_CLASS,
  LOGIN_PATH,
  PRIVACY_PATH,
  SIGNUP_FORM_COPY,
  TERMS_PATH,
} from '../../lib/constants.ts';
import type { AccountFormRules, SignupState } from '../../lib/types.ts';
import { signup } from './signup.ts';

const initialState: SignupState = { error: null, sent: false };

export function SignupForm({ rules }: { rules: AccountFormRules }) {
  const [state, action, pending] = useActionState(signup, initialState);
  if (state.sent)
    return (
      <div>
        <h1 className="account-title">{SIGNUP_FORM_COPY.sentTitle}</h1>
        <p className="account-lead" role="status">
          {SIGNUP_FORM_COPY.sentBody}
        </p>
        <Link href={LOGIN_PATH} className="account-return">
          {SIGNUP_FORM_COPY.signInLink}
        </Link>
      </div>
    );
  return (
    <form action={action} aria-busy={pending}>
      <h1 className="account-title">{SIGNUP_FORM_COPY.title}</h1>
      <p className="account-lead">{SIGNUP_FORM_COPY.lead}</p>
      <div className="account-fields">
        <div className="account-field">
          <Label htmlFor="email">Email address</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            maxLength={rules.emailMax}
            required
            aria-invalid={state.error !== null}
            aria-describedby={state.error === null ? undefined : 'signup-error'}
            className="account-input"
          />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="accepted"
            required
            className={`${CHECKBOX_CLASS} mt-0.5`}
          />
          <span>
            {SIGNUP_FORM_COPY.agree}{' '}
            <Link href={TERMS_PATH} className="text-brand underline">
              {SIGNUP_FORM_COPY.terms}
            </Link>{' '}
            {SIGNUP_FORM_COPY.and}{' '}
            <Link href={PRIVACY_PATH} className="text-brand underline">
              {SIGNUP_FORM_COPY.privacy}
            </Link>
            .
          </span>
        </label>
      </div>
      {state.error === null ? null : (
        <p id="signup-error" role="alert" className="account-error">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="account-submit">
        {pending ? SIGNUP_FORM_COPY.pending : SIGNUP_FORM_COPY.submit}
      </Button>
      <p className="account-reset-help">
        <strong className="block font-medium text-ink">
          {SIGNUP_FORM_COPY.signInPrompt}
        </strong>
        <Link href={LOGIN_PATH} className="account-return">
          {SIGNUP_FORM_COPY.signInLink}
        </Link>
      </p>
    </form>
  );
}
