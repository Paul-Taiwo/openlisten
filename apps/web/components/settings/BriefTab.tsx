'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  BRIEF_EMAIL_SAVE_REASON,
  CHECKBOX_CLASS,
  QUIET_DAY_NAMES,
  SELECT_CLASS,
  SETTINGS_TAB_PROBLEMS,
  SMTP_PASSWORD_AGAIN,
  QUIET_DAY_SEND_LABEL,
} from '../../lib/constants.ts';
import { keysSavable } from '../../lib/connections/keysSavable.ts';
import { saveSettingsTabAction } from '../../lib/settings/actions/saveSettingsTabAction.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type { BriefTabData } from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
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
  const [passwordAgain, setPasswordAgain] = useState(false);
  const [pending, startTransition] = useTransition();
  const emailEditable =
    manageEmail &&
    keysSavable(data.connections.status, data.connections.repairable);
  return (
    <>
      <form
        className="max-w-[760px]"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          startTransition(() =>
            form.confirm.run({
              askFirst: false,
              reason: BRIEF_EMAIL_SAVE_REASON,
              action: 'Save',
              attempt: async (password) => {
                const result = await saveSettingsTabAction(projectId, {
                  revision: data.connections.revision,
                  ...(emailEditable && form.changing
                    ? form.change
                    : { set: {}, clear: [] }),
                  password,
                  sources: null,
                  brief: { useDefault, schedule },
                  briefRoutes: manageRoutes
                    ? {
                        selected,
                        shown: data.destinations.map(({ id }) => id),
                      }
                    : null,
                }).catch(() => 'failed' as const);
                if (result === 'password') return 'password';
                setPasswordAgain(result === 'smtp-password');
                report(result);
                if (result === 'ok') {
                  onSaved();
                  router.refresh();
                }
                return 'done';
              },
            }),
          );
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
            {data.defaults.timezone} · {QUIET_DAY_NAMES[data.defaults.quietDay]}
            )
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
                      setSchedule({
                        ...schedule,
                        timezone: event.target.value,
                      });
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
                error={passwordAgain ? SMTP_PASSWORD_AGAIN : undefined}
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
              Choose which of this project’s destinations get the daily brief.
              New destinations get it by default. Linear never does. Change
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
        <SettingsSaveRow pending={pending} />
      </form>
      <PasswordConfirmDialog state={form.confirm.dialog} />
    </>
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
