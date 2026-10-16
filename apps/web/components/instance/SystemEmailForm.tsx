'use client';

import { useState } from 'react';

import {
  INSTANCE_EMAIL_STATUS,
  SYSTEM_EMAIL_FIELDS,
} from '../../lib/constants.ts';
import type { InstanceEmail } from '../../lib/types.ts';
import { CredentialCard } from '../setup/CredentialCard.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { Button } from '../ui/button.tsx';
import { InstanceSaveRow } from './InstanceSaveRow.tsx';
import { useInstanceSave } from './useInstanceSave.ts';

export function SystemEmailForm({
  revision,
  email,
}: {
  revision: number;
  email: InstanceEmail;
}) {
  const [values, setValues] = useState({
    host: email.host,
    port: email.port,
    user: email.user,
    from: email.from,
  });
  const [secret, setSecret] = useState('');
  const save = useInstanceSave(revision);
  return (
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
        {INSTANCE_EMAIL_STATUS}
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
            help={
              email.passwordSaved ? 'Saved. Leave blank to keep it.' : undefined
            }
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
            );
          }}
          className="mt-4 h-8 max-sm:h-11"
        >
          Remove system email
        </Button>
      ) : null}
      <InstanceSaveRow
        id="system-email"
        password={save.password}
        onPassword={save.setPassword}
        outcome={save.outcome}
        pending={save.pending}
        onConfirm={save.dismiss}
        onCancel={save.dismiss}
        keys
      />
    </form>
  );
}
