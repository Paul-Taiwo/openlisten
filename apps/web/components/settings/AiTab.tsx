'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { SETTINGS_TAB_PROBLEMS } from '../../lib/constants.ts';
import { keysSavable } from '../../lib/connections/keysSavable.ts';
import { saveSettingsTabAction } from '../../lib/settings/saveSettingsTabAction.ts';
import type { ConnectionsData, SettingsTabOutcome } from '../../lib/types.ts';
import { ConnectionSecret } from '../setup/ConnectionSecret.tsx';
import { ConnectionsNotices } from '../setup/ConnectionsNotices.tsx';
import { ConnectionTest } from '../setup/ConnectionTest.tsx';
import { CredentialCard } from '../setup/CredentialCard.tsx';
import { LlmFields } from '../setup/LlmFields.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useConnectionsForm } from '../setup/useConnectionsForm.ts';
import { Button } from '../ui/button.tsx';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';

function AiForm({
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
  const ollama = form.values.LLM_PROVIDER === 'ollama';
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
      <p className="mb-[22px] text-muted-foreground">
        Applies to every project in {workspaceName}.
      </p>
      <section className="pb-6">
        <h2 className="settings-heading">AI provider</h2>
        <p className="settings-lead">
          Choose your own provider. Local Ollama has no API charge.
        </p>
        <div className="grid gap-[18px]">
          <LlmFields form={form} columns="wide:grid-cols-2 wide:gap-x-6" />
        </div>
        <div className="mt-[18px] flex items-center gap-3">
          <ConnectionTest form={form} kind="ai" />
        </div>
      </section>
      <CredentialCard
        title="TypeSafe"
        detail="Optional Jev classifier. Summaries still use your LLM."
        configured={form.configured('TYPESAFE_API_KEY')}
      >
        <ConnectionSecret
          form={form}
          name="TYPESAFE_API_KEY"
          label="TypeSafe key"
        />
      </CredentialCard>
      {form.changing || (!form.locked && ollama) ? (
        <div className="mt-5 sm:max-w-sm">
          <SetupField
            id="settings-password"
            label="Your password"
            help="Needed to save key and provider changes, and to test a self-hosted Ollama address."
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

export function AiTab({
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
    <AiForm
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
