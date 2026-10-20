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
  DEFAULTS_RAISE_HELP,
  SELECT_CLASS,
} from '../../lib/constants.ts';
import { defaultsPasswordAsked } from '../../lib/settings/defaultsPasswordAsked.ts';
import { heldNote } from '../../lib/settings/heldNote.ts';
import { saveDefaultsAction } from '../../lib/settings/actions/saveDefaultsAction.ts';
import type {
  DefaultsData,
  DefaultsField,
  DefaultsForm,
  DefaultsKey,
  DefaultsOutcome,
} from '../../lib/types.ts';
import { SetupField } from '../setup/SetupField.tsx';
import { Button } from '../ui/button.tsx';
import { Label } from '../ui/label.tsx';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';

function DefaultsForm({
  projectId,
  workspaceName,
  data,
  saved,
  onSaved,
}: {
  projectId: string;
  workspaceName: string;
  data: DefaultsData;
  saved: boolean;
  onSaved: (saved: boolean) => void;
}) {
  const router = useRouter();
  const [values, setValues] = useState(data.values);
  const [password, setPassword] = useState('');
  const [outcome, setOutcome] = useState<DefaultsOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const set: DefaultsForm['set'] = {};
  const clear: DefaultsKey[] = [];
  for (const key of DEFAULTS_KEYS) {
    const value = (values[key] ?? '').trim();
    if (value === (data.values[key] ?? '')) continue;
    if (value !== '') set[key] = value;
    else if (data.stored.includes(key)) clear.push(key);
  }
  const askPassword = defaultsPasswordAsked(values, data, outcome);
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
        value={values[key] ?? ''}
        onChange={(event) => {
          setValues({ ...values, [key]: event.target.value });
        }}
      />
    );
  };
  return (
    <form
      className="max-w-[760px]"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        onSaved(false);
        startTransition(async () => {
          const result = await saveDefaultsAction(projectId, {
            revision: data.revision,
            set,
            clear,
            password: askPassword && password !== '' ? password : null,
          }).catch(() => 'failed' as const);
          setOutcome(result);
          if (result !== 'ok') return;
          onSaved(true);
          router.refresh();
        });
      }}
    >
      <p className="mb-2 text-muted-foreground">
        Applies to every project in {workspaceName}.
      </p>
      <p className="mb-[22px] text-xs text-muted-foreground">
        Projects use these unless they set their own.
      </p>
      {DEFAULTS_GROUPS.map((group) =>
        group.collapsed ? (
          <details key={group.title} className="settings-details">
            <summary className="settings-summary">{group.title}</summary>
            <div className="settings-grid mt-3.5">
              {group.fields.map(field)}
            </div>
          </details>
        ) : (
          <section key={group.title} className="form-section">
            <h2 className="settings-heading">{group.title}</h2>
            <div className="settings-grid">{group.fields.map(field)}</div>
            {group.capNote ? (
              <p className="mt-3 text-xs text-muted-foreground">
                Raising a default needs your password. Change one project’s cap
                on{' '}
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
                Send a short note on quiet days
              </label>
            ) : null}
          </section>
        ),
      )}
      {askPassword ? (
        <div className="mt-5 sm:max-w-sm">
          <SetupField
            id="defaults-password"
            label="Your password"
            help={DEFAULTS_RAISE_HELP}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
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
            ? DEFAULTS_PROBLEMS[outcome]
            : saved
              ? 'Saved.'
              : null
        }
        failed={outcome !== null && outcome !== 'ok'}
      />
    </form>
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
  const [saved, setSaved] = useState(false);
  const [saves, setSaves] = useState(0);
  return (
    <DefaultsForm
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
