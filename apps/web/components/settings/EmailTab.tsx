'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { SETTINGS_TAB_PROBLEMS } from '../../lib/constants.ts';
import { keysSavable } from '../../lib/connections/keysSavable.ts';
import { saveSettingsTabAction } from '../../lib/settings/actions/saveSettingsTabAction.ts';
import type { ConnectionsData, SettingsTabOutcome } from '../../lib/types.ts';
import { ConnectionSecret } from '../setup/ConnectionSecret.tsx';
import { ConnectionsNotices } from '../setup/ConnectionsNotices.tsx';
import { ConnectionText } from '../setup/ConnectionText.tsx';
import { CredentialCard } from '../setup/CredentialCard.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useConnectionsForm } from '../setup/useConnectionsForm.ts';
import { Button } from '../ui/button.tsx';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';

function EmailForm({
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
        Sends the daily brief.
      </p>
      <CredentialCard
        title="Brief email"
        detail="One email destination. Uses TLS when authenticated."
        configured={form.configured('SMTP_HOST', 'BRIEF_FROM', 'BRIEF_TO')}
      >
        <ConnectionText form={form} name="SMTP_HOST" label="SMTP host" />
        <ConnectionText form={form} name="SMTP_PORT" label="Port" />
        <ConnectionText form={form} name="SMTP_USER" label="Username" />
        <ConnectionSecret form={form} name="SMTP_PASSWORD" label="Password" />
        <ConnectionText form={form} name="BRIEF_FROM" label="From" />
        <ConnectionText
          form={form}
          name="BRIEF_TO"
          label="Recipients"
          help="Separate addresses with commas."
        />
      </CredentialCard>
      {form.changing ? (
        <div className="mt-5 sm:max-w-sm">
          <SetupField
            id="email-password"
            label="Your password"
            help="Needed to save email settings."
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
      {keysSavable(data.status, data.repairable) ? (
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

export function EmailTab({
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
    <EmailForm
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
