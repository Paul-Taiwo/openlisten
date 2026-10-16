'use client';

import { useState } from 'react';

import { CHECKBOX_CLASS } from '../../lib/constants.ts';
import { plural } from '../../lib/format/plural.ts';
import type { InstancePack } from '../../lib/types.ts';
import { InstanceSaveRow } from './InstanceSaveRow.tsx';
import { useInstanceSave } from './useInstanceSave.ts';

export function PacksForm({
  revision,
  packs,
}: {
  revision: number;
  packs: InstancePack[];
}) {
  const [available, setAvailable] = useState(
    packs.filter((pack) => pack.available).map(({ id }) => id),
  );
  const save = useInstanceSave(revision);
  const submit = () => {
    save.save({ section: 'packs', available }, false);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <fieldset disabled={save.pending} className="instance-fieldset">
        {packs.map((pack) => (
          <div key={pack.id} className="setting-row">
            <div>
              <b className="font-medium">
                {pack.id.toUpperCase()} · {pack.name}
              </b>
              <p className="setting-detail">
                {pack.description} Used by{' '}
                {plural(pack.projects, 'project', 'projects')}.
              </p>
            </div>
            <label className="flex shrink-0 items-center gap-2">
              <input
                type="checkbox"
                checked={available.includes(pack.id)}
                onChange={(event) => {
                  const on = event.target.checked;
                  save.edited();
                  setAvailable((current) =>
                    on
                      ? [...current, pack.id]
                      : current.filter((id) => id !== pack.id),
                  );
                }}
                className={CHECKBOX_CLASS}
              />
              Available
            </label>
          </div>
        ))}
      </fieldset>
      <p className="mt-3 text-xs text-muted-foreground">
        Changes apply at the next settings refresh.
      </p>
      <InstanceSaveRow
        id="packs"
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
