'use client';

import { TEAM_ACCESS_DISABLED } from '../../lib/constants.ts';

import type { InvitationInspection } from '@openlisten/core';
import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';

import { useAccountLink } from '../../hooks/accounts/useAccountLink.ts';
import { acceptInvitationAction } from '../../lib/members/acceptInvitationAction.ts';
import { inspectInvitationAction } from '../../lib/members/inspectInvitationAction.ts';
import type { AccountFormRules } from '../../lib/types.ts';
import { logout } from '../login/logout.ts';
import { Button } from '../../components/ui/button.tsx';
import { Input } from '../../components/ui/input.tsx';
import { Label } from '../../components/ui/label.tsx';

export function InvitationForm({ rules }: { rules: AccountFormRules }) {
  const link = useAccountLink();
  const [inspection, setInspection] = useState<
    InvitationInspection | { status: 'failed' } | null
  >(null);
  const [result, setResult] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    if (!link.loaded || link.token === null) return;
    let active = true;
    void inspectInvitationAction(link.token)
      .then((value) => {
        if (active) setInspection(value);
      })
      .catch(() => {
        if (active) setInspection({ status: 'failed' });
      });
    return () => {
      active = false;
    };
  }, [link.loaded, link.token]);
  if (!link.loaded || (link.token !== null && inspection === null))
    return <p role="status">Loading invitation…</p>;
  if (result === 'ok')
    return (
      <div className="auth-result">
        <h1 className="account-title">You’ve joined the workspace</h1>
        <p role="status" className="account-lead">
          Your membership is ready.
        </p>
        <Link
          className="auth-return"
          href={
            inspection?.status === 'ready' && inspection.signedIn
              ? '/account'
              : '/login'
          }
        >
          {inspection?.status === 'ready' && inspection.signedIn
            ? 'Open your account'
            : 'Sign in to continue'}
        </Link>
      </div>
    );
  if (inspection?.status === 'wrong-account' || result === 'wrong-account')
    return (
      <div className="auth-result">
        <h1 className="account-title">
          This invitation is for another account
        </h1>
        <p className="account-lead">
          Sign out before opening this invitation with the intended account.
        </p>
        <form action={logout} className="mt-5">
          <Button type="submit" className="account-submit">
            Sign out
          </Button>
        </form>
      </div>
    );
  if (inspection?.status === 'gate' || result === 'gate')
    return (
      <div className="auth-result">
        <h1 className="account-title">Team access isn’t enabled yet</h1>
        <p className="account-lead">{TEAM_ACCESS_DISABLED}</p>
      </div>
    );
  if (
    link.token === null ||
    inspection?.status === 'invalid' ||
    result === 'invalid'
  )
    return (
      <div className="auth-result">
        <h1 className="account-title">This invitation can’t be used</h1>
        <p className="account-lead">
          It may have expired, been revoked or already been used.
        </p>
        <p className="account-reset-help">
          Ask the workspace owner for a new invitation.
        </p>
        <Button asChild className="reset-return">
          <Link href="/login">Back to sign in</Link>
        </Button>
      </div>
    );
  if (
    inspection === null ||
    inspection.status === 'failed' ||
    inspection.status === 'busy'
  )
    return (
      <div className="auth-result">
        <h1 className="account-title">
          {inspection?.status === 'busy'
            ? 'Too many attempts right now'
            : 'The invitation couldn’t be loaded'}
        </h1>
        <p className="account-lead">
          {inspection?.status === 'busy'
            ? 'Try again later.'
            : 'Check the connection and try again.'}
        </p>
        <Button
          className="reset-return"
          disabled={retrying}
          onClick={() => {
            if (link.token === null || retrying) return;
            setRetrying(true);
            void inspectInvitationAction(link.token)
              .then(setInspection, () => {
                setInspection({ status: 'failed' });
              })
              .finally(() => {
                setRetrying(false);
              });
          }}
        >
          Try again
        </Button>
      </div>
    );

  return (
    <form
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending || link.token === null) return;
        const { token } = link;
        const form = new FormData(event.currentTarget);
        startTransition(async () => {
          const response = await acceptInvitationAction(
            token,
            inspection.signedIn ? null : form.get('password'),
          ).catch(() => ({ status: 'failed' }));
          setResult(response.status);
        });
      }}
    >
      <h1 className="account-title">Join {inspection.workspaceName}</h1>
      <dl className="my-5 border-y py-4">
        <dt className="text-xs text-muted-foreground">Workspace</dt>
        <dd className="mb-3">{inspection.workspaceName}</dd>
        <dt className="text-xs text-muted-foreground">Role</dt>
        <dd className="mb-3 capitalize">{inspection.role}</dd>
        <dt className="text-xs text-muted-foreground">
          {inspection.signedIn ? 'Signed in as' : 'Invited email'}
        </dt>
        <dd className="break-all">{inspection.email}</dd>
      </dl>
      {inspection.signedIn ? (
        <p className="account-lead">Accept with your signed-in account.</p>
      ) : result === 'sign-in' ? (
        <div>
          <p className="account-lead">
            Sign in with the account this invitation was sent to, then reopen
            your invitation link.
          </p>
          <Link href="/login" className="auth-return">
            Sign in to continue
          </Link>
        </div>
      ) : (
        <div className="account-field">
          <Label htmlFor="invite-password">Password</Label>
          <Input
            id="invite-password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={rules.passwordMin}
            maxLength={rules.passwordMax}
            className="account-input"
          />
          <p className="field-help">
            Use at least {rules.passwordMin} characters.
          </p>
        </div>
      )}
      {result === 'failed' || result === 'busy' ? (
        <p role="alert" className="account-error">
          The invitation wasn’t accepted. Try again.
        </p>
      ) : null}
      {result === 'sign-in' ? null : (
        <Button
          type="submit"
          disabled={pending}
          className="account-submit mt-5"
        >
          {pending
            ? 'Accepting…'
            : inspection.signedIn
              ? 'Accept invitation'
              : 'Create account and join'}
        </Button>
      )}
    </form>
  );
}
