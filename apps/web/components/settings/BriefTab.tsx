'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  CHECKBOX_CLASS,
  QUIET_DAY_NAMES,
  SELECT_CLASS,
  SETTINGS_TAB_PROBLEMS,
} from '../../lib/constants.ts';
import { saveSettingsTabAction } from '../../lib/settings/saveSettingsTabAction.ts';
import type { BriefTabData, SettingsTabOutcome } from '../../lib/types.ts';
import { ConnectionSecret } from '../setup/ConnectionSecret.tsx';
import { ConnectionsNotices } from '../setup/ConnectionsNotices.tsx';
import { ConnectionText } from '../setup/ConnectionText.tsx';
import { CredentialCard } from '../setup/CredentialCard.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useConnectionsForm } from '../setup/useConnectionsForm.ts';
import { Button } from '../ui/button.tsx';
import { Label } from '../ui/label.tsx';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';

function BriefForm({
  projectId,
  projectName,
  data,
  saved,
  onSaved,
}: {
  projectId: string;
  projectName: string;
  data: BriefTabData;
  saved: boolean;
  onSaved: (saved: boolean) => void;
}) {
  const router = useRouter();
  const form = useConnectionsForm(data.connections);
  const [useDefault, setUseDefault] = useState(data.useDefault);
  const [schedule, setSchedule] = useState(data.schedule);
  const [outcome, setOutcome] = useState<SettingsTabOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const shown = useDefault ? data.defaults : schedule;
  return (
    <form
      className="max-w-[760px]"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        onSaved(false);
        startTransition(async () => {
          const result = await saveSettingsTabAction(projectId, {
            revision: data.connections.revision,
            ...(form.changing ? form.change : { set: {}, clear: [] }),
            password:
              form.changing && form.password !== '' ? form.password : null,
            sources: null,
            brief: { useDefault, schedule },
          }).catch(() => 'failed' as const);
          setOutcome(result);
          if (result !== 'ok') return;
          onSaved(true);
          router.refresh();
        });
      }}
    >
      <ConnectionsNotices data={data.connections} />
      <section className="pb-8">
        <h2 className="settings-heading">Daily brief</h2>
        <p className="settings-lead">
          One brief per project per day. Late-labelled mentions are included
          once. This schedule applies to {projectName}.
        </p>
        <label className="mb-[18px] flex items-center gap-2">
          <input
            type="checkbox"
            checked={useDefault}
            onChange={(event) => {
              setUseDefault(event.target.checked);
            }}
            className={CHECKBOX_CLASS}
          />
          Use the .env schedule ({data.defaults.time} · {data.defaults.timezone}{' '}
          · {QUIET_DAY_NAMES[data.defaults.quietDay]})
        </label>
        <div className="grid gap-[18px] wide:grid-cols-2 wide:gap-x-6">
          <SetupField
            id="brief-time"
            label="Send at"
            type="time"
            required
            disabled={useDefault}
            value={shown.time}
            onChange={(event) => {
              setSchedule({ ...schedule, time: event.target.value });
            }}
          />
          <div className="grid content-start gap-[7px]">
            <Label htmlFor="brief-zone" className="leading-normal font-medium">
              Timezone
            </Label>
            <select
              id="brief-zone"
              disabled={useDefault}
              value={shown.timezone}
              onChange={(event) => {
                setSchedule({ ...schedule, timezone: event.target.value });
              }}
              className={SELECT_CLASS}
            >
              {data.zones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          </div>
        </div>
        <label className="mt-2 flex items-center gap-2">
          <input
            type="checkbox"
            disabled={useDefault}
            checked={shown.quietDay === 'send'}
            onChange={(event) => {
              setSchedule({
                ...schedule,
                quietDay: event.target.checked ? 'send' : 'skip',
              });
            }}
            className={CHECKBOX_CLASS}
          />
          Send a short note on quiet days
        </label>
      </section>
      <CredentialCard
        title="SMTP email"
        detail="One email destination. Uses TLS when authenticated. Applies to every project."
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
            id="settings-password"
            label="Admin password"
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
      <SettingsSaveRow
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
    </form>
  );
}

export function BriefTab({
  projectId,
  projectName,
  data,
}: {
  projectId: string;
  projectName: string;
  data: BriefTabData;
}) {
  const [saved, setSaved] = useState(false);
  const [saves, setSaves] = useState(0);
  return (
    <BriefForm
      key={JSON.stringify([
        saves,
        data.connections.revision,
        data.useDefault,
        data.schedule,
      ])}
      projectId={projectId}
      projectName={projectName}
      data={data}
      saved={saved}
      onSaved={(done) => {
        setSaved(done);
        if (done) setSaves((count) => count + 1);
      }}
    />
  );
}
