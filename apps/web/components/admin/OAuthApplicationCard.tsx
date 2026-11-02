'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { usePasswordConfirm } from '../../hooks/auth/usePasswordConfirm.ts';
import {
  CHECKBOX_CLASS,
  ADMIN_SAVE_REASON,
  OAUTH_APPLICATION_PROBLEMS,
  OAUTH_APPLICATION_STATUS,
  OAUTH_PROVIDER_NAMES,
  OAUTH_SETUP_STEPS,
  OAUTH_SETUP_TITLE,
  SAVED_CLIENT_ID_HELP,
  SAVED_SECRET_HELP,
  SAVED_SECRET_MASK,
} from '../../lib/constants.ts';
import { saveOAuthApplicationAction } from '../../lib/oauth/actions/saveOAuthApplicationAction.ts';
import type {
  OAuthApplicationActionOutcome,
  OAuthApplicationView,
} from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { CredentialCard } from '../setup/CredentialCard.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useSaveResult } from '../toast/useSaveResult.ts';
import { Button } from '../ui/button.tsx';

export function OAuthApplicationCard({ app }: { app: OAuthApplicationView }) {
  const router = useRouter();
  const report = useSaveResult<
    Exclude<OAuthApplicationActionOutcome, 'confirm'>
  >(OAUTH_APPLICATION_PROBLEMS);
  const name = OAUTH_PROVIDER_NAMES[app.provider];
  const saved = app.status !== 'missing';
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [enabled, setEnabled] = useState(saved ? app.enabled : true);
  const [outcome, setOutcome] = useState<OAuthApplicationActionOutcome | null>(
    null,
  );
  const passwordConfirm = usePasswordConfirm();
  const { pending } = passwordConfirm.dialog;
  const status = app.credentialError
    ? OAUTH_APPLICATION_STATUS.invalid
    : app.status === 'saved'
      ? app.enabled
        ? OAUTH_APPLICATION_STATUS.ready
        : OAUTH_APPLICATION_STATUS.off
      : OAUTH_APPLICATION_STATUS[app.status];
  const save = (acknowledged: boolean) => {
    void passwordConfirm.run({
      askFirst: true,
      reason: ADMIN_SAVE_REASON,
      action: 'Save',
      attempt: async (password) => {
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
        if (result === 'password') return 'password';
        setOutcome(result);
        if (result !== 'confirm') report(result);
        if (result !== 'ok') return 'done';
        setClientId('');
        setClientSecret('');
        router.refresh();
        return 'done';
      },
    });
  };
  const edited = () => {
    setOutcome(null);
  };
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending) save(false);
        }}
      >
        <CredentialCard title={`${name} app`} detail={status}>
          <div className="mt-4 grid gap-[18px]">
            <details className="oauth-setup" open={!saved}>
              <summary className="oauth-setup-summary">
                {OAUTH_SETUP_TITLE(name)}
              </summary>
              <ol className="oauth-setup-steps">
                {OAUTH_SETUP_STEPS[app.provider].map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </details>
            {app.callbackUrl === null ? (
              <p className="text-xs text-muted-foreground">
                Connect needs this server on HTTPS. Set APP_URL to your HTTPS
                address and restart, then register the callback shown here.
                People can still add {name} manually.
              </p>
            ) : (
              <SetupField
                id={`${app.provider}-callback`}
                label="Callback URL"
                readOnly
                value={app.callbackUrl}
                help={`Add exactly this address to your ${name} app’s redirect URLs before anyone connects. Without it, ${name} refuses with a redirect error.${app.callbackUrl.startsWith('http:') ? ' Local development only. Use HTTPS for a shared server.' : ''}`}
              />
            )}
            <SetupField
              id={`${app.provider}-client-id`}
              label="Client ID"
              autoComplete="off"
              placeholder={saved ? SAVED_SECRET_MASK : undefined}
              value={clientId}
              help={saved ? SAVED_CLIENT_ID_HELP : undefined}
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
              placeholder={saved ? SAVED_SECRET_MASK : undefined}
              value={clientSecret}
              help={
                saved
                  ? SAVED_SECRET_HELP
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
              Existing connections keep using the previous app unless it is
              turned off or revoked.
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
        <div className="mt-[25px] flex items-center justify-end gap-4">
          <Button
            type="submit"
            disabled={pending}
            className="h-8 px-[17px] max-sm:h-11"
          >
            {pending ? 'Saving…' : `Save ${name} app`}
          </Button>
        </div>
      </form>
      <PasswordConfirmDialog state={passwordConfirm.dialog} />
    </>
  );
}
