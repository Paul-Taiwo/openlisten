'use client';

import { useState } from 'react';

import type { AdminField } from '../../lib/types.ts';
import { AdminInput } from './AdminInput.tsx';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { AdminSaveRow } from './AdminSaveRow.tsx';
import { useAdminSave } from './useAdminSave.ts';

export function LimitsForm({
  revision,
  fields,
  jevModels,
}: {
  revision: number;
  fields: AdminField[];
  jevModels: AdminField;
}) {
  const initial = Object.fromEntries(
    fields.map(({ key, value }) => [key, value]),
  );
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [models, setModels] = useState(jevModels.value);
  const save = useAdminSave(revision);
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
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <fieldset disabled={save.pending} className="admin-fieldset">
          <section className="settings-section">
            <div className="admin-grid">
              {fields.map((field) => (
                <AdminInput
                  key={field.key}
                  field={field}
                  value={values[field.key] ?? ''}
                  invalid={save.invalid.includes(field.key)}
                  onChange={(value) => {
                    save.edited();
                    setValues((current) => ({
                      ...current,
                      [field.key]: value,
                    }));
                  }}
                />
              ))}
            </div>
          </section>
          <section className="settings-section">
            <h2 className="settings-heading">Jev models</h2>
            <AdminInput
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
        <AdminSaveRow
          outcome={save.outcome}
          pending={save.pending}
          onConfirm={save.confirm}
          onCancel={save.dismiss}
        />
      </form>
      <PasswordConfirmDialog state={save.dialog} />
    </>
  );
}
