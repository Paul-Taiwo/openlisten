'use client';

import { useState } from 'react';

import { connectionsChange } from '../../lib/connections/connectionsChange.ts';
import { testConnectionAction } from '../../lib/connections/testConnectionAction.ts';
import type {
  ConnectionKey,
  ConnectionsData,
  ConnectionsFormState,
} from '../../lib/types.ts';

export function useConnectionsForm(
  data: ConnectionsData,
): ConnectionsFormState {
  const [values, setValues] = useState(data.values);
  const [cleared, setCleared] = useState<ConnectionKey[]>([]);
  const [password, setPassword] = useState('');
  const [checks, setChecks] = useState<ConnectionsFormState['checks']>({});
  const locked = data.status !== 'ok';
  const change = connectionsChange(data, values, cleared);
  return {
    data,
    values,
    cleared,
    password,
    checks,
    locked,
    change,
    changing:
      !locked &&
      (Object.keys(change.set).length > 0 || change.clear.length > 0),
    setValue: (name, value) => {
      setValues((current) => ({ ...current, [name]: value }));
    },
    setCleared: (name, clear) => {
      setCleared((current) =>
        clear ? [...current, name] : current.filter((key) => key !== name),
      );
    },
    setPassword,
    configured: (...keys) =>
      keys.every(
        (key) =>
          !cleared.includes(key) &&
          (data.stored.includes(key) ||
            data.fromEnv.includes(key) ||
            (values[key] ?? '') !== ''),
      ),
    runCheck: (kind) => {
      setChecks((current) => ({ ...current, [kind]: 'pending' }));
      void testConnectionAction(
        data.projectId,
        kind,
        change,
        password === '' ? null : password,
      )
        .catch(() => 'failed' as const)
        .then((outcome) => {
          setChecks((current) => ({ ...current, [kind]: outcome }));
        });
    },
  };
}
