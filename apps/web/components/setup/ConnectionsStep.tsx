'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { saveConnectionsAction } from '../../lib/connections/actions/saveConnectionsAction.ts';
import {
  CHECKBOX_CLASS,
  CONNECTION_PROBLEMS,
  KEY_SAVE_REASON,
  NO_KEY_SOURCES,
  SETUP_FORM_ID,
} from '../../lib/constants.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import type {
  ConnectionsData,
  SaveConnectionsOutcome,
  SetupStep,
} from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { Button } from '../ui/button.tsx';
import { ConnectionSecret } from './ConnectionSecret.tsx';
import { ConnectionsNotices } from './ConnectionsNotices.tsx';
import { ConnectionTest } from './ConnectionTest.tsx';
import { ConnectionText } from './ConnectionText.tsx';
import { CredentialCard } from './CredentialCard.tsx';
import { LlmFields } from './LlmFields.tsx';
import { SetupCard } from './SetupCard.tsx';
import { SetupField } from './SetupField.tsx';
import { useConnectionsForm } from './useConnectionsForm.ts';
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
  const form = useConnectionsForm(data);
  const [sources, setSources] = useState({
    hn: data.sources.hn,
    lobsters: data.sources.lobsters,
    rss: data.sources.rss[0] ?? '',
  });
  const [problem, setProblem] = useState<Exclude<
    SaveConnectionsOutcome,
    'ok'
  > | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <>
      <form
        id={SETUP_FORM_ID}
        onSubmit={(event) => {
          event.preventDefault();
          const target = submitTarget(event, returnTo);
          startTransition(() =>
            form.confirm.run({
              askFirst: false,
              reason: KEY_SAVE_REASON,
              action: 'Save',
              attempt: async (password) => {
                const outcome = await saveConnectionsAction(draftId, {
                  revision: data.revision,
                  ...(form.changing ? form.change : { set: {}, clear: [] }),
                  password,
                  sources: {
                    hn: sources.hn,
                    lobsters: sources.lobsters,
                    rss: [
                      ...(sources.rss.trim() === ''
                        ? []
                        : [sources.rss.trim()]),
                      ...data.sources.rss.slice(1),
                    ],
                  },
                }).catch(() => 'failed' as const);
                if (outcome === 'password') return 'password';
                if (outcome === 'ok') router.push(setupUrl(draftId, target));
                else setProblem(outcome);
                return 'done';
              },
            }),
          );
        }}
      >
        <SetupCard
          title="Connect your sources and AI"
          lead="Use your own keys. Secrets are stored encrypted. You can skip optional connections and add them later."
        >
          <ConnectionsNotices data={data} />
          <div className="grid gap-4">
            <CredentialCard
              source="x"
              title="X"
              detail="Official API only. No polling until setup is complete."
              configured={form.configured('X_BEARER_TOKEN')}
            >
              <ConnectionSecret
                form={form}
                name="X_BEARER_TOKEN"
                label="X bearer token"
              />
            </CredentialCard>
            <CredentialCard
              source="reddit"
              title="Reddit"
              detail="Optional. Approved app credentials."
              configured={form.configured(
                'REDDIT_CLIENT_ID',
                'REDDIT_CLIENT_SECRET',
                'REDDIT_USERNAME',
                'REDDIT_PASSWORD',
                'REDDIT_USER_AGENT',
              )}
              test={<ConnectionTest form={form} kind="reddit" />}
            >
              <ConnectionText
                form={form}
                name="REDDIT_CLIENT_ID"
                label="Reddit client id"
              />
              <ConnectionSecret
                form={form}
                name="REDDIT_CLIENT_SECRET"
                label="Reddit client secret"
              />
              <ConnectionText
                form={form}
                name="REDDIT_USERNAME"
                label="Reddit username"
                help="The account that owns the app."
              />
              <ConnectionSecret
                form={form}
                name="REDDIT_PASSWORD"
                label="Reddit password"
              />
              <ConnectionText
                form={form}
                name="REDDIT_USER_AGENT"
                label="Reddit user agent"
              />
            </CredentialCard>
            <CredentialCard
              source="github"
              title="GitHub"
              detail="Public issues and discussions."
              configured={form.configured('GITHUB_TOKEN')}
              test={<ConnectionTest form={form} kind="github" />}
            >
              <ConnectionSecret
                form={form}
                name="GITHUB_TOKEN"
                label="GitHub token"
              />
            </CredentialCard>
            <CredentialCard
              source="bluesky"
              title="Bluesky"
              detail="Your handle and app password."
              configured={form.configured(
                'BLUESKY_HANDLE',
                'BLUESKY_APP_PASSWORD',
              )}
              test={<ConnectionTest form={form} kind="bluesky" />}
            >
              <ConnectionText
                form={form}
                name="BLUESKY_HANDLE"
                label="Bluesky handle"
              />
              <ConnectionSecret
                form={form}
                name="BLUESKY_APP_PASSWORD"
                label="Bluesky app password"
              />
            </CredentialCard>
            <CredentialCard
              title="AI provider"
              detail="Bring your own provider. Local Ollama has no API charge."
              test={<ConnectionTest form={form} kind="ai" />}
            >
              <LlmFields form={form} columns="sm:grid-cols-2 sm:gap-6" />
            </CredentialCard>
            <CredentialCard
              title="TypeSafe"
              detail="Optional Jev classifier."
              configured={form.configured('TYPESAFE_API_KEY')}
            >
              <ConnectionSecret
                form={form}
                name="TYPESAFE_API_KEY"
                label="TypeSafe key"
              />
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
      <PasswordConfirmDialog state={form.confirm.dialog} />
    </>
  );
}
