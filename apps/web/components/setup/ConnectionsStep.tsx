'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { connectionsChange } from '../../lib/connections/connectionsChange.ts';
import { saveConnectionsAction } from '../../lib/connections/saveConnectionsAction.ts';
import { testConnectionAction } from '../../lib/connections/testConnectionAction.ts';
import {
  CHECKBOX_CLASS,
  LLM_PROVIDER_OPTIONS,
  NO_KEY_SOURCES,
  SELECT_CLASS,
  CHECK_RESULTS,
  CONNECTION_PROBLEMS,
  SETUP_FORM_ID,
} from '../../lib/constants.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import type {
  CheckOutcome,
  ConnectionCheckKind,
  ConnectionKey,
  ConnectionsData,
  SaveConnectionsOutcome,
  SetupStep,
} from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { Label } from '../ui/label.tsx';
import { CredentialCard } from './CredentialCard.tsx';
import { SecretField } from './SecretField.tsx';
import { SettingsRecovery } from './SettingsRecovery.tsx';
import { SetupCard } from './SetupCard.tsx';
import { SetupField } from './SetupField.tsx';
import { WizardFooter } from './WizardFooter.tsx';

export function ConnectionsStep({
  draftId,
  data,
  returnTo,
}: {
  draftId: string;
  data: ConnectionsData;
  returnTo: SetupStep;
}) {
  const router = useRouter();
  const [values, setValues] = useState(data.values);
  const [cleared, setCleared] = useState<ConnectionKey[]>([]);
  const [password, setPassword] = useState('');
  const [sources, setSources] = useState({
    hn: data.sources.hn,
    lobsters: data.sources.lobsters,
    rss: data.sources.rss[0] ?? '',
  });
  const [checks, setChecks] = useState<
    Partial<Record<ConnectionCheckKind, CheckOutcome | 'pending'>>
  >({});
  const [problem, setProblem] = useState<Exclude<
    SaveConnectionsOutcome,
    'ok'
  > | null>(null);
  const [pending, startTransition] = useTransition();
  const locked = data.status !== 'ok';
  const pendingChange = connectionsChange(data, values, cleared);
  const changing =
    !locked &&
    (Object.keys(pendingChange.set).length > 0 ||
      pendingChange.clear.length > 0);
  const provider = values.LLM_PROVIDER;
  const configured = (...keys: ConnectionKey[]) =>
    keys.every(
      (key) =>
        !cleared.includes(key) &&
        (data.stored.includes(key) ||
          data.fromEnv.includes(key) ||
          (values[key] ?? '') !== ''),
    );
  const text = (name: ConnectionKey, label: string, help?: string) => (
    <SetupField
      id={`connection-${name}`}
      label={label}
      help={help}
      disabled={locked}
      value={values[name] ?? ''}
      onChange={(event) => {
        setValues((current) => ({ ...current, [name]: event.target.value }));
      }}
    />
  );
  const secret = (name: ConnectionKey, label: string) => (
    <SecretField
      name={name}
      label={label}
      value={values[name] ?? ''}
      stored={data.stored.includes(name)}
      fromEnv={data.fromEnv.includes(name)}
      cleared={cleared.includes(name)}
      disabled={locked}
      onChange={(value) => {
        setValues((current) => ({ ...current, [name]: value }));
      }}
      onClear={(clear) => {
        setCleared((current) =>
          clear ? [...current, name] : current.filter((key) => key !== name),
        );
      }}
    />
  );
  const test = (kind: ConnectionCheckKind) => (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={locked || checks[kind] === 'pending'}
        onClick={() => {
          setChecks((current) => ({ ...current, [kind]: 'pending' }));
          void testConnectionAction(
            kind,
            connectionsChange(data, values, cleared),
            password === '' ? null : password,
          )
            .catch(() => 'failed' as const)
            .then((outcome) => {
              setChecks((current) => ({ ...current, [kind]: outcome }));
            });
        }}
        className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
      >
        Test connection
      </Button>
      <span aria-live="polite" className="text-xs text-muted-foreground">
        {checks[kind] === undefined ? null : CHECK_RESULTS[checks[kind]]}
      </span>
    </>
  );
  return (
    <form
      id={SETUP_FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        const target = submitTarget(event, returnTo);
        startTransition(async () => {
          const outcome = await saveConnectionsAction(draftId, {
            revision: data.revision,
            ...(changing ? pendingChange : { set: {}, clear: [] }),
            password: changing && password !== '' ? password : null,
            sources: {
              hn: sources.hn,
              lobsters: sources.lobsters,
              rss: [
                ...(sources.rss.trim() === '' ? [] : [sources.rss.trim()]),
                ...data.sources.rss.slice(1),
              ],
            },
          }).catch(() => 'failed' as const);
          if (outcome !== 'ok') {
            setProblem(outcome);
            return;
          }
          router.push(setupUrl(draftId, target));
        });
      }}
    >
      <SetupCard
        title="Connect your sources and AI"
        lead="Use your own keys. Secrets stay encrypted in your instance. You can skip optional connections and add them later."
      >
        {data.status === 'unreadable' ? <SettingsRecovery /> : null}
        {data.status === 'locked' ? (
          <div role="status" className="mb-5 rounded-md bg-fill p-4">
            <b className="font-medium">Saved keys are locked</b>
            <p className="mt-1 text-muted-foreground">
              Keys were saved with an ENCRYPTION_KEY that isn’t set now. Set the
              same ENCRYPTION_KEY in .env and restart. Polling, classification
              and alerts are paused until then. You can still choose the free
              sources below.
            </p>
          </div>
        ) : null}
        {data.status === 'env-invalid' ? (
          <div role="status" className="mb-5 rounded-md bg-fill p-4">
            <b className="font-medium">Some .env settings aren’t valid</b>
            <p className="mt-1 text-muted-foreground">
              Check {data.problems.join(', ')} in .env and restart, or save a
              working value here. Polling, classification and alerts are paused
              until then.
            </p>
          </div>
        ) : null}
        {data.status === 'no-key' ? (
          <div role="status" className="mb-5 rounded-md bg-fill p-4">
            <b className="font-medium">Keys can’t be saved here yet</b>
            <p className="mt-1 text-muted-foreground">
              Set ENCRYPTION_KEY in .env and restart. Until then, Openlisten
              uses the keys in .env. You can still choose the free sources
              below.
            </p>
          </div>
        ) : null}
        <div className="grid gap-4">
          <CredentialCard
            source="x"
            title="X"
            detail="Official API only. No polling until setup is complete."
            configured={configured('X_BEARER_TOKEN')}
          >
            {secret('X_BEARER_TOKEN', 'X bearer token')}
          </CredentialCard>
          <CredentialCard
            source="reddit"
            title="Reddit"
            detail="Optional. Approved app credentials."
            configured={configured(
              'REDDIT_CLIENT_ID',
              'REDDIT_CLIENT_SECRET',
              'REDDIT_USERNAME',
              'REDDIT_PASSWORD',
              'REDDIT_USER_AGENT',
            )}
            test={test('reddit')}
          >
            {text('REDDIT_CLIENT_ID', 'Reddit client id')}
            {secret('REDDIT_CLIENT_SECRET', 'Reddit client secret')}
            {text(
              'REDDIT_USERNAME',
              'Reddit username',
              'The account that owns the app.',
            )}
            {secret('REDDIT_PASSWORD', 'Reddit password')}
            {text('REDDIT_USER_AGENT', 'Reddit user agent')}
          </CredentialCard>
          <CredentialCard
            source="github"
            title="GitHub"
            detail="Public issues and discussions."
            configured={configured('GITHUB_TOKEN')}
            test={test('github')}
          >
            {secret('GITHUB_TOKEN', 'GitHub token')}
          </CredentialCard>
          <CredentialCard
            source="bluesky"
            title="Bluesky"
            detail="Your handle and app password."
            configured={configured('BLUESKY_HANDLE', 'BLUESKY_APP_PASSWORD')}
            test={test('bluesky')}
          >
            {text('BLUESKY_HANDLE', 'Bluesky handle')}
            {secret('BLUESKY_APP_PASSWORD', 'Bluesky app password')}
          </CredentialCard>
          <CredentialCard
            title="AI provider"
            detail="Bring your own provider. Local Ollama has no API charge."
            test={test('ai')}
          >
            <div className="grid gap-4 sm:grid-cols-2 sm:gap-6">
              <div className="grid content-start gap-[7px]">
                <Label
                  htmlFor="connection-LLM_PROVIDER"
                  className="leading-normal font-medium"
                >
                  Provider
                </Label>
                <select
                  id="connection-LLM_PROVIDER"
                  disabled={locked}
                  value={provider}
                  onChange={(event) => {
                    setValues((current) => ({
                      ...current,
                      LLM_PROVIDER: event.target.value,
                    }));
                  }}
                  className={SELECT_CLASS}
                >
                  {LLM_PROVIDER_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              {text('LLM_MODEL', 'Model')}
            </div>
            {provider === 'anthropic'
              ? secret('ANTHROPIC_API_KEY', 'Anthropic API key')
              : null}
            {provider === 'openai'
              ? secret('OPENAI_API_KEY', 'OpenAI API key')
              : null}
            {provider === 'ollama'
              ? text('OLLAMA_BASE_URL', 'Ollama base URL')
              : null}
            {provider === 'ollama' ? null : (
              <>
                {text(
                  'LLM_PRICE_INPUT_PER_MTOK',
                  'Input price per million tokens (USD)',
                  'From your provider’s price list. Needed so spend can be capped.',
                )}
                {text(
                  'LLM_PRICE_OUTPUT_PER_MTOK',
                  'Output price per million tokens (USD)',
                )}
              </>
            )}
          </CredentialCard>
          <CredentialCard
            title="TypeSafe"
            detail="Optional Jev classifier."
            configured={configured('TYPESAFE_API_KEY')}
          >
            {secret('TYPESAFE_API_KEY', 'TypeSafe key')}
          </CredentialCard>
          <section className="rounded-md border p-4">
            <h2 className="text-base font-medium">No-key sources</h2>
            <div className="mt-3 grid gap-2">
              {NO_KEY_SOURCES.map(({ key, label }) => (
                <label key={key} className="flex min-h-9 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={sources[key]}
                    onChange={(event) => {
                      setSources((current) => ({
                        ...current,
                        [key]: event.target.checked,
                      }));
                    }}
                    className={CHECKBOX_CLASS}
                  />
                  {label}
                </label>
              ))}
              <SetupField
                id="connection-rss"
                label="RSS URL"
                type="url"
                placeholder="https://"
                value={sources.rss}
                onChange={(event) => {
                  setSources((current) => ({
                    ...current,
                    rss: event.target.value,
                  }));
                }}
              />
            </div>
          </section>
        </div>
        {changing || (!locked && provider === 'ollama') ? (
          <div className="mt-5 grid gap-1 sm:max-w-sm">
            <SetupField
              id="connections-password"
              label="Admin password"
              help="Needed to save key and provider changes, and to test a self-hosted Ollama address."
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
            />
          </div>
        ) : null}
        {problem === null ? null : (
          <div role="alert" className="mt-4 grid gap-2 text-xs text-danger">
            <p>{CONNECTION_PROBLEMS[problem]}</p>
            {problem === 'conflict' ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  router.refresh();
                }}
                className="h-8 w-fit max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
              >
                Reload
              </Button>
            ) : null}
          </div>
        )}
      </SetupCard>
      <WizardFooter
        step="connections"
        submitLabel="Continue"
        disabled={pending}
      />
    </form>
  );
}
