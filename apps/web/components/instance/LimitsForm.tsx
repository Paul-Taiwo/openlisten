'use client';

import { useState } from 'react';

import type { InstanceField } from '../../lib/types.ts';
import { InstanceInput } from './InstanceInput.tsx';
import { InstanceSaveRow } from './InstanceSaveRow.tsx';
import { useInstanceSave } from './useInstanceSave.ts';

export function LimitsForm({
  revision,
  fields,
  jevModels,
}: {
  revision: number;
  fields: InstanceField[];
  jevModels: InstanceField;
}) {
  const initial = Object.fromEntries(
    fields.map(({ key, value }) => [key, value]),
  );
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [models, setModels] = useState(jevModels.value);
  const save = useInstanceSave(revision);
  const submit = () => {
    save.save(
      {
        section: 'limits',
        limits: Object.fromEntries(
          Object.entries(values).filter(
            ([key, value]) => initial[key] !== value,
          ),
        ),
        jevModels: models === jevModels.value ? null : models,
      },
      false,
    );
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <fieldset disabled={save.pending} className="instance-fieldset">
        <section className="settings-section">
          <div className="instance-grid">
            {fields.map((field) => (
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
          </div>
        </section>
        <section className="settings-section">
          <h2 className="settings-heading">Jev models</h2>
          <InstanceInput
            field={jevModels}
            value={models}
            invalid={save.invalid.includes(jevModels.key)}
            onChange={(value) => {
              save.edited();
              setModels(value);
            }}
          />
        </section>
      </fieldset>
      <InstanceSaveRow
        id="limits"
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
