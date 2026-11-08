'use client';

import { useState } from 'react';

import {
  ADMIN_EMAIL_STATUS,
  SAVED_SECRET_HELP,
  SAVED_SECRET_MASK,
  SMTP_PASSWORD_AGAIN,
  SYSTEM_EMAIL_FIELDS,
} from '../../lib/constants.ts';
import type { AdminEmail } from '../../lib/types.ts';
import { CredentialCard } from '../setup/CredentialCard.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { Button } from '../ui/button.tsx';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { AdminSaveRow } from './AdminSaveRow.tsx';
import { useAdminSave } from './useAdminSave.ts';

export function SystemEmailForm({
  revision,
  email,
}: {
  revision: number;
  email: AdminEmail;
}) {
  const [values, setValues] = useState({
    host: email.host,
    port: email.port,
    user: email.user,
    from: email.from,
  });
  const [secret, setSecret] = useState('');
  const save = useAdminSave(revision);
  const passwordAgain = save.outcome?.status === 'smtp-password';
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save.save(
            { section: 'system-email', email: values, password: secret },
            false,
          );
        }}
      >
        <p className="mb-[22px] text-xs text-muted-foreground">
          {ADMIN_EMAIL_STATUS}
        </p>
        <CredentialCard title="System email" configured={email.configured}>
          <div className="mt-4 grid gap-[18px]">
            {SYSTEM_EMAIL_FIELDS.map(({ name, label, type }) => (
              <SetupField
                key={name}
                id={`system-email-${name}`}
                label={label}
                type={type}
                value={values[name]}
                aria-invalid={
                  save.invalid.includes(name) ||
                  save.invalid.includes(`email.${name}`)
                }
                onChange={(event) => {
                  const next = event.target.value;
                  setValues((current) => ({ ...current, [name]: next }));
                }}
              />
            ))}
            <SetupField
              id="system-email-secret"
              label="Password"
              type="password"
              autoComplete="new-password"
              placeholder={email.passwordSaved ? SAVED_SECRET_MASK : undefined}
              help={
                email.passwordSaved && !passwordAgain
                  ? SAVED_SECRET_HELP
                  : undefined
              }
              error={passwordAgain ? SMTP_PASSWORD_AGAIN : undefined}
              value={secret}
              onChange={(event) => {
                setSecret(event.target.value);
              }}
            />
          </div>
        </CredentialCard>
        {email.configured ? (
          <Button
            type="button"
            variant="outline"
            disabled={save.pending}
            onClick={() => {
              save.save(
                { section: 'system-email', email: null, password: null },
                false,
                'Remove',
              );
            }}
            className="mt-4 h-8 max-sm:h-11"
          >
            Remove system email
          </Button>
        ) : null}
        <AdminSaveRow
          outcome={save.outcome}
          pending={save.pending}
          onConfirm={save.dismiss}
          onCancel={save.dismiss}
          keys
        />
      </form>
      <PasswordConfirmDialog state={save.dialog} />
    </>
  );
}
