'use client';

import { useState } from 'react';

import { CHECKBOX_CLASS, SIGNUP_COPY } from '../../lib/constants.ts';
import type { AdminField } from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { AdminInput } from './AdminInput.tsx';
import { AdminSaveRow } from './AdminSaveRow.tsx';
import { useAdminSave } from './useAdminSave.ts';

export function PlansForm({
  revision,
  fields,
  signupOpen,
  maxWorkspaces,
  emailReady,
  freeCount,
}: {
  revision: number;
  fields: AdminField[];
  signupOpen: boolean;
  maxWorkspaces: AdminField;
  emailReady: boolean;
  freeCount: number;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map(({ key, value }) => [key, value])),
  );
  const [open, setOpen] = useState(signupOpen);
  const [cap, setCap] = useState(maxWorkspaces.value);
  const save = useAdminSave(revision);
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save.save(
            {
              section: 'plans',
              free: values,
              signupOpen: open,
              maxWorkspaces: cap,
            },
            false,
          );
        }}
      >
        <fieldset disabled={save.pending} className="admin-fieldset">
          <section className="settings-section">
            <h2 className="settings-heading">Free plan</h2>
            <div className="admin-grid">
              {fields.map((field) => (
                <AdminInput
                  key={field.key}
                  showKey={false}
                  field={field}
                  value={values[field.key] ?? ''}
                  invalid={save.invalid.some((key) => key.endsWith(field.key))}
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
            <h2 className="settings-heading">{SIGNUP_COPY.title}</h2>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={open}
                disabled={!emailReady && !open}
                onChange={(event) => {
                  save.edited();
                  setOpen(event.target.checked);
                }}
                className={CHECKBOX_CLASS}
              />
              {SIGNUP_COPY.open}
            </label>
            <p className="field-help mt-1">
              {emailReady ? SIGNUP_COPY.openHelp : SIGNUP_COPY.emailNeeded}
            </p>
            <div className="admin-grid mt-4">
              <AdminInput
                showKey={false}
                field={maxWorkspaces}
                value={cap}
                invalid={save.invalid.some((key) =>
                  key.endsWith(maxWorkspaces.key),
                )}
                onChange={(value) => {
                  save.edited();
                  setCap(value);
                }}
              />
            </div>
            <p className="field-help mt-1">
              {SIGNUP_COPY.freeCount(freeCount)}
            </p>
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
