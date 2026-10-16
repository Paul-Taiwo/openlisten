'use client';

import { useEffect, useState } from 'react';

import { plural } from '../../lib/format/plural.ts';
import type { InstanceGroup } from '../../lib/types.ts';
import { InstanceInput } from './InstanceInput.tsx';
import { InstanceSaveRow } from './InstanceSaveRow.tsx';
import { useInstanceSave } from './useInstanceSave.ts';

export function InstanceValuesForm({
  section,
  revision,
  groups,
}: {
  section: 'prices' | 'advanced';
  revision: number;
  groups: InstanceGroup[];
}) {
  const initial = Object.fromEntries(
    groups.flatMap(({ fields }) =>
      fields.map(({ key, value }) => [key, value]),
    ),
  );
  const [values, setValues] = useState<Record<string, string>>(initial);
  const collapsible = section === 'advanced';
  const [open, setOpen] = useState<string[]>(
    collapsible ? groups.slice(0, 1).map(({ id }) => id) : [],
  );
  const save = useInstanceSave(revision);
  const changed = Object.fromEntries(
    Object.entries(values).filter(([key, value]) => initial[key] !== value),
  );
  const submit = () => {
    save.save({ section, values: changed }, false);
  };
  const [firstInvalid] = save.invalid;
  useEffect(() => {
    if (firstInvalid !== undefined)
      document.getElementById(`instance-${firstInvalid}`)?.focus();
  }, [firstInvalid]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {groups.map((group) => {
        const errors = group.fields.filter(({ key }) =>
          save.invalid.includes(key),
        ).length;
        const fields = (
          <fieldset
            disabled={save.pending}
            className="instance-fieldset instance-grid"
          >
            {group.fields.map((field) => (
              <InstanceInput
                key={field.key}
                field={field}
                value={values[field.key] ?? ''}
                invalid={save.invalid.includes(field.key)}
                onChange={(value) => {
                  save.edited();
                  setValues((current) => ({ ...current, [field.key]: value }));
                }}
              />
            ))}
          </fieldset>
        );
        return collapsible ? (
          <details
            key={group.id}
            open={open.includes(group.id) || errors > 0}
            onToggle={(event) => {
              const shown = event.currentTarget.open;
              setOpen((current) =>
                shown
                  ? [...current, group.id]
                  : current.filter((id) => id !== group.id),
              );
            }}
            className="settings-details"
          >
            <summary className="settings-summary">
              {group.title}
              {errors > 0 ? (
                <span className="ml-2 text-xs text-danger">
                  {plural(errors, 'error', 'errors')}
                </span>
              ) : null}
            </summary>
            <div className="mt-3.5">{fields}</div>
          </details>
        ) : (
          <section key={group.id} className="form-section">
            <h2 className="settings-heading">{group.title}</h2>
            {fields}
          </section>
        );
      })}
      <InstanceSaveRow
        id={section}
        password={save.password}
        onPassword={save.setPassword}
        outcome={save.outcome}
        pending={save.pending}
        onConfirm={save.confirm}
        onCancel={save.dismiss}
      />
    </form>
  );
}
