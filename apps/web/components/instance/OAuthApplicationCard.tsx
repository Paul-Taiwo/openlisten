'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  CHECKBOX_CLASS,
  INSTANCE_PASSWORD_HELP,
  OAUTH_APPLICATION_PROBLEMS,
  OAUTH_APPLICATION_STATUS,
  OAUTH_PROVIDER_NAMES,
} from '../../lib/constants.ts';
import { saveOAuthApplicationAction } from '../../lib/oauth/actions/saveOAuthApplicationAction.ts';
import type {
  OAuthApplicationActionOutcome,
  OAuthApplicationView,
} from '../../lib/types.ts';
import { CredentialCard } from '../setup/CredentialCard.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { Button } from '../ui/button.tsx';

export function OAuthApplicationCard({ app }: { app: OAuthApplicationView }) {
  const router = useRouter();
  const name = OAUTH_PROVIDER_NAMES[app.provider];
  const saved = app.status !== 'missing';
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [enabled, setEnabled] = useState(saved ? app.enabled : true);
  const [password, setPassword] = useState('');
  const [outcome, setOutcome] = useState<OAuthApplicationActionOutcome | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const status = app.credentialError
    ? OAUTH_APPLICATION_STATUS.invalid
    : app.status === 'saved'
      ? app.enabled
        ? OAUTH_APPLICATION_STATUS.ready
        : OAUTH_APPLICATION_STATUS.off
      : OAUTH_APPLICATION_STATUS[app.status];
  const save = (acknowledged: boolean) => {
    startTransition(async () => {
      const result = await saveOAuthApplicationAction(
        {
          provider: app.provider,
          applicationId: app.applicationId,
          revision: app.revision,
          clientId: clientId.trim() === '' ? null : clientId,
          clientSecret: clientSecret.trim() === '' ? null : clientSecret,
          enabled,
        },
        password,
        acknowledged,
      ).catch((): OAuthApplicationActionOutcome => 'failed');
      setOutcome(result);
      if (result !== 'ok') return;
      setClientId('');
      setClientSecret('');
      setPassword('');
      router.refresh();
    });
  };
  const edited = () => {
    setOutcome(null);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending) save(false);
      }}
    >
      <CredentialCard title={`${name} app`} detail={status}>
        <div className="mt-4 grid gap-[18px]">
          {app.callbackUrl === null ? (
            <p className="text-xs text-muted-foreground">
              Connect needs this server on HTTPS. Set APP_URL to your HTTPS
              address and restart, then register the callback shown here. People
              can still add {name} manually.
            </p>
          ) : (
            <SetupField
              id={`${app.provider}-callback`}
              label="Callback URL"
              readOnly
              value={app.callbackUrl}
              help={`Register exactly this address in your ${name} app.${app.callbackUrl.startsWith('http:') ? ' Local development only. Use HTTPS for a shared server.' : ''}`}
            />
          )}
          <SetupField
            id={`${app.provider}-client-id`}
            label="Client ID"
            autoComplete="off"
            value={clientId}
            help={
              saved
                ? 'Saved. Leave blank to keep it. A new client ID means a different app.'
                : undefined
            }
            onChange={(event) => {
              setClientId(event.target.value);
              edited();
            }}
          />
          <SetupField
            id={`${app.provider}-client-secret`}
            label="Client secret"
            type="password"
            autoComplete="new-password"
            value={clientSecret}
            help={
              saved
                ? 'Saved. Leave blank to keep it.'
                : 'Stored encrypted. Never shown again.'
            }
            onChange={(event) => {
              setClientSecret(event.target.value);
              edited();
            }}
          />
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => {
                setEnabled(event.target.checked);
                edited();
              }}
              className={CHECKBOX_CLASS}
            />
            Let people connect {name}
          </label>
        </div>
      </CredentialCard>
      {outcome === 'confirm' ? (
        <div role="alert" className="mt-4 rounded-md bg-fill p-4">
          <p>
            A new client ID is a different app. New connections will use it.
            Existing connections keep using the previous app unless it is turned
            off or revoked.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                save(true);
              }}
              className="h-8 max-sm:h-11"
            >
              Save new app
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={edited}
              className="h-8 max-sm:h-11"
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      <div className="mt-6 sm:max-w-sm">
        <SetupField
          id={`${app.provider}-password`}
          label="Your password"
          help={INSTANCE_PASSWORD_HELP}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
      </div>
      <div className="mt-[25px] flex items-center justify-between gap-4">
        <span
          aria-live="polite"
          className={
            outcome === null || outcome === 'ok' || outcome === 'confirm'
              ? 'text-xs text-muted-foreground'
              : 'text-xs text-danger'
          }
        >
          {outcome === null || outcome === 'confirm'
            ? null
            : outcome === 'ok'
              ? 'Saved.'
              : OAUTH_APPLICATION_PROBLEMS[outcome]}
        </span>
        <Button
          type="submit"
          disabled={pending}
          className="h-8 px-[17px] max-sm:h-11"
        >
          {pending ? 'Saving…' : `Save ${name} app`}
        </Button>
      </div>
    </form>
  );
}
