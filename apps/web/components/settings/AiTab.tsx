'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  EFFORT_PROVIDER,
  JEV_CARD_KEYS,
  KEY_SAVE_REASON,
  LLM_EFFORT_OPTIONS,
  SETTINGS_TAB_PROBLEMS,
} from '../../lib/constants.ts';
import { jevModelOptions } from '../../lib/connections/jevModelOptions.ts';
import { keysSavable } from '../../lib/connections/keysSavable.ts';
import { pickChange } from '../../lib/connections/pickChange.ts';
import { saveSettingsTabAction } from '../../lib/settings/actions/saveSettingsTabAction.ts';
import type { ConnectionsData } from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { ConnectionSecret } from '../setup/ConnectionSecret.tsx';
import { ConnectionSelect } from '../setup/ConnectionSelect.tsx';
import { ConnectionText } from '../setup/ConnectionText.tsx';
import { ConnectionsNotices } from '../setup/ConnectionsNotices.tsx';
import { ConnectionTest } from '../setup/ConnectionTest.tsx';
import { CredentialCard } from '../setup/CredentialCard.tsx';
import { LlmFields } from '../setup/LlmFields.tsx';
import { useConnectionsForm } from '../setup/useConnectionsForm.ts';
import { useSaveResult } from '../toast/useSaveResult.ts';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';

function AiForm({
  projectId,
  workspaceName,
  data,
  onSaved,
}: {
  projectId: string;
  workspaceName: string;
  data: ConnectionsData;
  onSaved: () => void;
}) {
  const router = useRouter();
  const report = useSaveResult(SETTINGS_TAB_PROBLEMS);
  const form = useConnectionsForm(data);
  const [pending, startTransition] = useTransition();
  const savable = keysSavable(data.status, data.repairable);
  const save = (jev: boolean) => {
    if (pending) return;
    const change = pickChange(form.change, JEV_CARD_KEYS, jev);
    startTransition(() =>
      form.confirm.run({
        askFirst: false,
        reason: KEY_SAVE_REASON,
        action: 'Save',
        attempt: async (password) => {
          const result = await saveSettingsTabAction(projectId, {
            revision: data.revision,
            ...(form.changing ? change : { set: {}, clear: [] }),
            password,
            sources: null,
          }).catch(() => 'failed' as const);
          if (result === 'password') return 'password';
          report(result);
          if (result === 'ok') {
            onSaved();
            router.refresh();
          }
          return 'done';
        },
      }),
    );
  };
  return (
    <div className="max-w-[760px]">
      <ConnectionsNotices data={data} sourcesBelow={false} />
      <p className="mb-[22px] text-muted-foreground">
        Applies to every project in {workspaceName}.
      </p>
      <form
        className="pb-6"
        onSubmit={(event) => {
          event.preventDefault();
          save(false);
        }}
      >
        <h2 className="settings-heading">AI provider</h2>
        <p className="settings-lead">
          Use your own provider. Local Ollama has no API charge.
        </p>
        <div className="grid gap-[18px]">
          <LlmFields form={form} columns="wide:grid-cols-2 wide:gap-x-6" />
        </div>
        <div className="settings-grid mt-[18px]">
          {form.values.LLM_PROVIDER === EFFORT_PROVIDER ? (
            <ConnectionSelect
              form={form}
              name="LLM_EFFORT"
              label="Effort"
              options={LLM_EFFORT_OPTIONS}
              help="How much the model thinks before it labels a batch."
            />
          ) : null}
          <ConnectionText
            form={form}
            name="LLM_MAX_OUTPUT_TOKENS"
            label="Max output tokens"
            help={
              data.adminAi === null
                ? 'Per classify call.'
                : `Per classify call. Admin limit: ${String(data.adminAi.minOutputTokens)} to ${String(data.adminAi.maxOutputTokens)}.`
            }
          />
          <ConnectionText
            form={form}
            name="SUMMARY_MIN_RELEVANCE"
            label="Summaries from relevance"
            help="0 to 100. Mentions at or above this get an AI summary."
          />
        </div>
        <div className="mt-[18px] flex items-center gap-3">
          <ConnectionTest form={form} kind="ai" />
        </div>
        {savable ? (
          <SettingsSaveRow keys pending={pending} label="Save AI provider" />
        ) : null}
      </form>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save(true);
        }}
      >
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
          <ConnectionSelect
            form={form}
            name="JEV_MODEL"
            label="Jev model"
            options={jevModelOptions(data, form.values.JEV_MODEL)}
            help={
              data.adminAi !== null &&
              form.values.JEV_MODEL !== undefined &&
              !data.adminAi.jevModels.includes(form.values.JEV_MODEL)
                ? 'This model is no longer offered. Choose a supported one to classify with Jev again.'
                : 'Models the super admin offers.'
            }
          />
          <ConnectionText
            form={form}
            name="JEV_MIN_LABEL_CONFIDENCE"
            label="Label confidence"
            help="0 to 1. Below this, a pack label falls back to its parent label."
          />
        </CredentialCard>
        {savable ? (
          <SettingsSaveRow keys pending={pending} label="Save TypeSafe" />
        ) : null}
      </form>
      <PasswordConfirmDialog state={form.confirm.dialog} />
    </div>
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
  const [saves, setSaves] = useState(0);
  return (
    <AiForm
      key={JSON.stringify([saves, data.revision])}
      projectId={projectId}
      workspaceName={workspaceName}
      data={data}
      onSaved={() => {
        setSaves((count) => count + 1);
      }}
    />
  );
}
