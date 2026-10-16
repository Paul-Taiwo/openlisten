'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  CHECKBOX_CLASS,
  QUIET_DAY_NAMES,
  SELECT_CLASS,
  SETTINGS_TAB_PROBLEMS,
} from '../../lib/constants.ts';
import { saveSettingsTabAction } from '../../lib/settings/saveSettingsTabAction.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type { BriefTabData, SettingsTabOutcome } from '../../lib/types.ts';
import { ConnectionsNotices } from '../setup/ConnectionsNotices.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { Button } from '../ui/button.tsx';
import { Label } from '../ui/label.tsx';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';

function BriefForm({
  projectId,
  projectName,
  emailLink,
  data,
  saved,
  onSaved,
}: {
  projectId: string;
  projectName: string;
  emailLink: boolean;
  data: BriefTabData;
  saved: boolean;
  onSaved: (saved: boolean) => void;
}) {
  const router = useRouter();
  const [useDefault, setUseDefault] = useState(data.useDefault);
  const [schedule, setSchedule] = useState(data.schedule);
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
            revision: data.connections.revision,
            set: {},
            clear: [],
            password: null,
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
          Use the workspace default ({data.defaults.time} ·{' '}
          {data.defaults.timezone} · {QUIET_DAY_NAMES[data.defaults.quietDay]})
        </label>
        {useDefault ? null : (
          <>
            <div className="grid gap-[18px] wide:grid-cols-2 wide:gap-x-6">
              <SetupField
                id="brief-time"
                label="Send at"
                type="time"
                required
                value={schedule.time}
                onChange={(event) => {
                  setSchedule({ ...schedule, time: event.target.value });
                }}
              />
              <div className="grid content-start gap-[7px]">
                <Label
                  htmlFor="brief-zone"
                  className="leading-normal font-medium"
                >
                  Timezone
                </Label>
                <select
                  id="brief-zone"
                  value={schedule.timezone}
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
                checked={schedule.quietDay === 'send'}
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
          </>
        )}
      </section>
      {emailLink ? (
        <p className="text-xs text-muted-foreground">
          Email delivery is set in{' '}
          <Link
            href={settingsUrl(projectId, 'email')}
            className="font-medium text-brand"
          >
            Workspace · Email
          </Link>
          .
        </p>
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
  emailLink,
  data,
}: {
  projectId: string;
  projectName: string;
  emailLink: boolean;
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
      emailLink={emailLink}
      data={data}
      saved={saved}
      onSaved={(done) => {
        setSaved(done);
        if (done) setSaves((count) => count + 1);
      }}
    />
  );
}
