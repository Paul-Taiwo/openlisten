'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  SETTINGS_TAB_PROBLEMS,
  SOURCE_CREDENTIAL_KEYS,
} from '../../lib/constants.ts';
import { keysSavable } from '../../lib/connections/keysSavable.ts';
import { saveSettingsTabAction } from '../../lib/settings/saveSettingsTabAction.ts';
import type { ConnectionsData, SettingsTabOutcome } from '../../lib/types.ts';
import { ConnectionSecret } from '../setup/ConnectionSecret.tsx';
import { ConnectionsNotices } from '../setup/ConnectionsNotices.tsx';
import { ConnectionTest } from '../setup/ConnectionTest.tsx';
import { ConnectionText } from '../setup/ConnectionText.tsx';
import { CredentialCard } from '../setup/CredentialCard.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useConnectionsForm } from '../setup/useConnectionsForm.ts';
import { Button } from '../ui/button.tsx';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';

function ConnectionsForm({
  projectId,
  workspaceName,
  data,
  saved,
  onSaved,
}: {
  projectId: string;
  workspaceName: string;
  data: ConnectionsData;
  saved: boolean;
  onSaved: (saved: boolean) => void;
}) {
  const router = useRouter();
  const form = useConnectionsForm(data);
  const [outcome, setOutcome] = useState<SettingsTabOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <form
      className="max-w-[760px]"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        onSaved(false);
        startTransition(async () => {
          const result = await saveSettingsTabAction(projectId, {
            revision: data.revision,
            ...(form.changing ? form.change : { set: {}, clear: [] }),
            password:
              form.changing && form.password !== '' ? form.password : null,
            sources: null,
          }).catch(() => 'failed' as const);
          setOutcome(result);
          if (result !== 'ok') return;
          onSaved(true);
          router.refresh();
        });
      }}
    >
      <ConnectionsNotices data={data} sourcesBelow={false} />
      <p className="mb-2 text-muted-foreground">
        Applies to every project in {workspaceName}.
      </p>
      <p className="mb-[22px] text-xs text-muted-foreground">
        Saving a key never turns on a source. Each project chooses its sources.
      </p>
      <div className="grid gap-4">
        <CredentialCard
          source="x"
          title="X"
          detail="Your own official API key. Spend counts against each project’s cap."
          configured={form.configured('X_BEARER_TOKEN')}
        >
          <ConnectionSecret
            form={form}
            name="X_BEARER_TOKEN"
            label="Bearer token"
          />
          {form.cleared.includes('X_BEARER_TOKEN') ? (
            <p role="status" className="text-xs text-(--warning)">
              {data.fromEnv.includes('X_BEARER_TOKEN')
                ? 'Use .env token; X will need to be enabled again on each project.'
                : 'Removing the saved X token turns X off on every project.'}
            </p>
          ) : null}
        </CredentialCard>
        <CredentialCard
          source="reddit"
          title="Reddit"
          detail="Optional. Your own approved app credentials."
          configured={form.configured(...SOURCE_CREDENTIAL_KEYS.reddit)}
          test={<ConnectionTest form={form} kind="reddit" />}
        >
          <ConnectionText
            form={form}
            name="REDDIT_CLIENT_ID"
            label="Client id"
          />
          <ConnectionSecret
            form={form}
            name="REDDIT_CLIENT_SECRET"
            label="Client secret"
          />
          <ConnectionText
            form={form}
            name="REDDIT_USERNAME"
            label="Username"
            help="The account that owns the app."
          />
          <ConnectionSecret
            form={form}
            name="REDDIT_PASSWORD"
            label="Password"
          />
          <ConnectionText
            form={form}
            name="REDDIT_USER_AGENT"
            label="User agent"
          />
        </CredentialCard>
        <CredentialCard
          source="github"
          title="GitHub"
          detail="Token for public issues and discussions."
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
          configured={form.configured(...SOURCE_CREDENTIAL_KEYS.bluesky)}
          test={<ConnectionTest form={form} kind="bluesky" />}
        >
          <ConnectionText form={form} name="BLUESKY_HANDLE" label="Handle" />
          <ConnectionSecret
            form={form}
            name="BLUESKY_APP_PASSWORD"
            label="App password"
          />
        </CredentialCard>
      </div>
      {form.changing ? (
        <div className="mt-5 sm:max-w-sm">
          <SetupField
            id="connections-password"
            label="Your password"
            help="Needed to save key changes."
            type="password"
            autoComplete="current-password"
            value={form.password}
            onChange={(event) => {
              form.setPassword(event.target.value);
            }}
          />
        </div>
      ) : null}
      {outcome === 'conflict' ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            router.refresh();
          }}
          className="mt-4 h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
        >
          Reload
        </Button>
      ) : null}
      {keysSavable(data.status) ? (
        <SettingsSaveRow
          keys
          pending={pending}
          message={
            outcome !== null && outcome !== 'ok'
              ? SETTINGS_TAB_PROBLEMS[outcome]
              : saved
                ? 'Saved.'
                : null
          }
          failed={outcome !== null && outcome !== 'ok'}
        />
      ) : null}
    </form>
  );
}

export function ConnectionsTab({
  projectId,
  workspaceName,
  data,
}: {
  projectId: string;
  workspaceName: string;
  data: ConnectionsData;
}) {
  const [saved, setSaved] = useState(false);
  const [saves, setSaves] = useState(0);
  return (
    <ConnectionsForm
      key={JSON.stringify([saves, data.revision])}
      projectId={projectId}
      workspaceName={workspaceName}
      data={data}
      saved={saved}
      onSaved={(done) => {
        setSaved(done);
        if (done) setSaves((count) => count + 1);
      }}
    />
  );
}
