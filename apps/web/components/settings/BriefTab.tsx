'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  CHECKBOX_CLASS,
  QUIET_DAY_NAMES,
  SELECT_CLASS,
  SETTINGS_TAB_PROBLEMS,
  QUIET_DAY_SEND_LABEL,
} from '../../lib/constants.ts';
import { keysSavable } from '../../lib/connections/keysSavable.ts';
import { changeAsksPassword } from '../../lib/settings/changeAsksPassword.ts';
import { saveSettingsTabAction } from '../../lib/settings/actions/saveSettingsTabAction.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type { BriefTabData, SettingsTabOutcome } from '../../lib/types.ts';
import { ConnectionSecret } from '../setup/ConnectionSecret.tsx';
import { ConnectionsNotices } from '../setup/ConnectionsNotices.tsx';
import { ConnectionText } from '../setup/ConnectionText.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useConnectionsForm } from '../setup/useConnectionsForm.ts';
import { Label } from '../ui/label.tsx';
import { useSaveResult } from '../toast/useSaveResult.ts';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';

function BriefForm({
  projectId,
  projectName,
  manageEmail,
  manageRoutes,
  data,
  onSaved,
}: {
  projectId: string;
  projectName: string;
  manageEmail: boolean;
  manageRoutes: boolean;
  data: BriefTabData;
  onSaved: () => void;
}) {
  const router = useRouter();
  const report = useSaveResult(SETTINGS_TAB_PROBLEMS);
  const form = useConnectionsForm(data.connections);
  const [useDefault, setUseDefault] = useState(data.useDefault);
  const [schedule, setSchedule] = useState(data.schedule);
  const [selected, setSelected] = useState(
    data.destinations.filter(({ briefs }) => briefs).map(({ id }) => id),
  );
  const [outcome, setOutcome] = useState<SettingsTabOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const emailEditable =
    manageEmail &&
    keysSavable(data.connections.status, data.connections.repairable);
  const asksPassword =
    outcome === 'password' ||
    (form.changing && changeAsksPassword(form.change));
  return (
    <form
      className="max-w-[760px]"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        startTransition(async () => {
          const result = await saveSettingsTabAction(projectId, {
            revision: data.connections.revision,
            ...(emailEditable && form.changing
              ? form.change
              : { set: {}, clear: [] }),
            password:
              asksPassword && form.password !== '' ? form.password : null,
            sources: null,
            brief: { useDefault, schedule },
            briefRoutes: manageRoutes
              ? {
                  selected,
                  shown: data.destinations.map(({ id }) => id),
                }
              : null,
          }).catch(() => 'failed' as const);
          setOutcome(result);
          report(result);
          if (result !== 'ok') return;
          onSaved();
          router.refresh();
        });
      }}
    >
      <ConnectionsNotices data={data.connections} />
      <section className="pb-8">
        <h2 className="settings-heading">Schedule</h2>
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
            <div className="settings-grid">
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
              {QUIET_DAY_SEND_LABEL}
            </label>
          </>
        )}
      </section>
      {emailEditable ? (
        <section className="border-t pt-8 pb-8">
          <h2 className="settings-heading">Brief email</h2>
          <p className="settings-lead">
            Shared by every project in this workspace. Uses TLS when
            authenticated. Invitations and password resets use the Admin email
            separately.
          </p>
          <div className="settings-grid">
            <ConnectionText form={form} name="SMTP_HOST" label="SMTP host" />
            <ConnectionText form={form} name="SMTP_PORT" label="Port" />
            <ConnectionText form={form} name="SMTP_USER" label="Username" />
            <ConnectionSecret
              form={form}
              name="SMTP_PASSWORD"
              label="SMTP password"
            />
            <ConnectionText form={form} name="BRIEF_FROM" label="From" />
            <ConnectionText
              form={form}
              name="BRIEF_TO"
              label="Recipients"
              help="Separate addresses with commas."
            />
          </div>
        </section>
      ) : null}
      {manageRoutes ? (
        <section className="border-t pt-8 pb-8">
          <h2 className="settings-heading">Brief destinations</h2>
          <p className="settings-lead">
            Choose which of this project’s destinations get the daily brief. New
            destinations get it by default. Linear never does. Change
            destination addresses and credentials in Destinations.
          </p>
          {data.destinations.length === 0 ? (
            <p className="text-muted-foreground">
              No destinations yet.{' '}
              <Link
                href={settingsUrl(projectId, 'routes')}
                className="font-medium text-brand"
              >
                Add one in Destinations
              </Link>
              .
            </p>
          ) : (
            <div className="grid gap-[5px]">
              {data.destinations.map((destination) => (
                <label
                  key={destination.id}
                  className="flex items-center gap-2 break-all max-sm:min-h-11"
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(destination.id)}
                    onChange={(event) => {
                      setSelected((current) =>
                        event.target.checked
                          ? [...current, destination.id]
                          : current.filter((id) => id !== destination.id),
                      );
                    }}
                    className={CHECKBOX_CLASS}
                  />
                  {destination.label}
                </label>
              ))}
            </div>
          )}
        </section>
      ) : null}
      {asksPassword ? (
        <div className="mt-5 sm:max-w-sm">
          <SetupField
            id="brief-password"
            error={
              outcome === 'password'
                ? SETTINGS_TAB_PROBLEMS.password
                : undefined
            }
            label="Your password"
            help="Needed to save email server or recipient changes."
            type="password"
            autoComplete="current-password"
            value={form.password}
            onChange={(event) => {
              form.setPassword(event.target.value);
            }}
          />
        </div>
      ) : null}
      <SettingsSaveRow pending={pending} />
    </form>
  );
}

export function BriefTab({
  projectId,
  projectName,
  manageEmail,
  manageRoutes,
  data,
}: {
  projectId: string;
  projectName: string;
  manageEmail: boolean;
  manageRoutes: boolean;
  data: BriefTabData;
}) {
  const [saves, setSaves] = useState(0);
  return (
    <BriefForm
      key={JSON.stringify([
        saves,
        data.connections.revision,
        data.useDefault,
        data.schedule,
        data.destinations,
      ])}
      projectId={projectId}
      projectName={projectName}
      manageEmail={manageEmail}
      manageRoutes={manageRoutes}
      data={data}
      onSaved={() => {
        setSaves((count) => count + 1);
      }}
    />
  );
}
