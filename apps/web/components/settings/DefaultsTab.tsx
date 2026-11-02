'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  BUDGET_PATH,
  CHECKBOX_CLASS,
  DEFAULTS_GROUPS,
  DEFAULTS_KEYS,
  DEFAULTS_PROBLEMS,
  DEFAULTS_SAVE_REASON,
  SELECT_CLASS,
  QUIET_DAY_SEND_LABEL,
} from '../../lib/constants.ts';
import { heldNote } from '../../lib/settings/heldNote.ts';
import { saveDefaultsAction } from '../../lib/settings/actions/saveDefaultsAction.ts';
import { usePasswordConfirm } from '../../hooks/auth/usePasswordConfirm.ts';
import type {
  DefaultsData,
  DefaultsField,
  DefaultsGroup,
  DefaultsForm,
  DefaultsKey,
} from '../../lib/types.ts';
import { InfoTip } from '../InfoTip.tsx';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { Label } from '../ui/label.tsx';
import { useSaveResult } from '../toast/useSaveResult.ts';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';

function DefaultsForm({
  projectId,
  workspaceName,
  data,
  onSaved,
}: {
  projectId: string;
  workspaceName: string;
  data: DefaultsData;
  onSaved: () => void;
}) {
  const router = useRouter();
  const report = useSaveResult(DEFAULTS_PROBLEMS);
  const [values, setValues] = useState(data.values);
  const confirm = usePasswordConfirm();
  const [pending, startTransition] = useTransition();
  const set: DefaultsForm['set'] = {};
  const clear: DefaultsKey[] = [];
  for (const key of DEFAULTS_KEYS) {
    const value = (values[key] ?? '').trim();
    if (value === (data.values[key] ?? '')) continue;
    if (value !== '') set[key] = value;
    else if (data.stored.includes(key)) clear.push(key);
  }
  const field = ({ key, label, type, help }: DefaultsField) => {
    const note = heldNote(data, key);
    const text = [data.limitHelp[key] ?? help, note]
      .filter((part) => part !== undefined && part !== null)
      .join(' ');
    const id = `defaults-${key}`;
    if (type === 'zone')
      return (
        <div key={key} className="field-stack">
          <Label htmlFor={id} className="field-label">
            {label}
          </Label>
          <select
            id={id}
            value={values[key] ?? ''}
            onChange={(event) => {
              setValues({ ...values, [key]: event.target.value });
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
      );
    return (
      <SetupField
        key={key}
        id={id}
        label={label}
        help={text === '' ? undefined : text}
        type={type}
        inputMode={type === 'number' ? 'decimal' : undefined}
        step={type === 'number' ? 'any' : undefined}
        value={values[key] ?? ''}
        onChange={(event) => {
          setValues({ ...values, [key]: event.target.value });
        }}
      />
    );
  };
  return (
    <>
      <form
        className="max-w-[760px]"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          startTransition(() =>
            confirm.run({
              askFirst: false,
              reason: DEFAULTS_SAVE_REASON,
              action: 'Save',
              attempt: async (password) => {
                const result = await saveDefaultsAction(projectId, {
                  revision: data.revision,
                  set,
                  clear,
                  password,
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
        }}
      >
        <p className="mb-2 text-muted-foreground">
          Applies to every project in {workspaceName}.
        </p>
        <p className="mb-[22px] text-xs text-muted-foreground">
          Projects use these unless they set their own.
        </p>
        {DEFAULTS_GROUPS.map((group: DefaultsGroup) =>
          group.collapsed ? (
            <details key={group.title} className="settings-details">
              <summary className="settings-summary">
                {group.title}
                {group.info === undefined ? null : (
                  <span
                    onClick={(event) => {
                      event.preventDefault();
                    }}
                  >
                    <InfoTip topic={group.title} text={group.info} />
                  </span>
                )}
              </summary>
              <div className="settings-grid mt-3.5">
                {group.fields.map(field)}
              </div>
            </details>
          ) : (
            <section key={group.title} className="form-section">
              <h2 className="settings-heading">
                {group.title}
                {group.info === undefined ? null : (
                  <InfoTip topic={group.title} text={group.info} />
                )}
              </h2>
              <div className="settings-grid">{group.fields.map(field)}</div>
              {group.capNote ? (
                <p className="mt-3 text-xs text-muted-foreground">
                  Raising a default needs your password. Change one project’s
                  cap on{' '}
                  <Link href={BUDGET_PATH} className="text-brand">
                    Budget
                  </Link>
                  . Caps add up across projects.
                </p>
              ) : null}
              {group.quietDay ? (
                <label className="mt-3 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={values.BRIEF_QUIET_DAY === 'send'}
                    onChange={(event) => {
                      setValues({
                        ...values,
                        BRIEF_QUIET_DAY: event.target.checked ? 'send' : 'skip',
                      });
                    }}
                    className={CHECKBOX_CLASS}
                  />
                  {QUIET_DAY_SEND_LABEL}
                </label>
              ) : null}
            </section>
          ),
        )}
        <SettingsSaveRow pending={pending} />
      </form>
      <PasswordConfirmDialog state={confirm.dialog} />
    </>
  );
}

export function DefaultsTab({
  projectId,
  workspaceName,
  data,
}: {
  projectId: string;
  workspaceName: string;
  data: DefaultsData;
}) {
  const [saves, setSaves] = useState(0);
  return (
    <DefaultsForm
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
