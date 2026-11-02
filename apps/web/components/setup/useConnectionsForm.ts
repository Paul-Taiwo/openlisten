'use client';

import { useState } from 'react';

import { connectionsChange } from '../../lib/connections/connectionsChange.ts';
import { testConnectionAction } from '../../lib/connections/actions/testConnectionAction.ts';
import { CONNECTION_TEST_REASON } from '../../lib/constants.ts';
import { usePasswordConfirm } from '../../hooks/auth/usePasswordConfirm.ts';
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
  const [checks, setChecks] = useState<ConnectionsFormState['checks']>({});
  const confirm = usePasswordConfirm();
  const locked = data.status !== 'ok';
  const change = connectionsChange(data, values, cleared);
  return {
    data,
    values,
    cleared,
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
    confirm,
    configured: (...keys) =>
      keys.every(
        (key) =>
          !cleared.includes(key) &&
          (data.stored.includes(key) || (values[key] ?? '') !== ''),
      ),
    runCheck: (kind) => {
      setChecks((current) => ({ ...current, [kind]: 'pending' }));
      void confirm.run({
        askFirst: false,
        reason: CONNECTION_TEST_REASON,
        action: 'Test',
        attempt: async (password) => {
          const outcome = await testConnectionAction(
            data.projectId,
            kind,
            change,
            password,
          ).catch(() => 'failed' as const);
          if (outcome === 'password') {
            setChecks((current) => ({ ...current, [kind]: undefined }));
            return 'password';
          }
          setChecks((current) => ({ ...current, [kind]: outcome }));
          return 'done';
        },
      });
    },
  };
}
