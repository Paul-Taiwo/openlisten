import { describe, expect, it } from 'vitest';

import { instanceSaveReducer } from '../lib/instance/instanceSaveReducer.ts';
import type { InstanceForm, InstanceSaveState } from '../lib/types.ts';

const idle: InstanceSaveState = {
  outcome: null,
  proposal: null,
  pending: false,
};
const lowered: InstanceForm = {
  section: 'packs',
  available: [],
};
const edited: InstanceForm = { section: 'packs', available: ['ng'] };
const confirm = {
  status: 'confirm',
  impact: { kind: 'packs', projects: 2 },
} as const;

describe('instanceSaveReducer', () => {
  it('keeps the exact proposal the confirmation described', () => {
    const asked = instanceSaveReducer(
      instanceSaveReducer(idle, { type: 'submit', form: lowered }),
      { type: 'result', outcome: confirm },
    );
    expect(asked).toEqual({
      outcome: confirm,
      proposal: lowered,
      pending: false,
    });
  });

  it('drops the confirmation and its proposal when the form is edited', () => {
    const asked = instanceSaveReducer(
      instanceSaveReducer(idle, { type: 'submit', form: lowered }),
      { type: 'result', outcome: confirm },
    );
    expect(instanceSaveReducer(asked, { type: 'edited' })).toEqual(idle);
    const resubmitted = instanceSaveReducer(
      instanceSaveReducer(asked, { type: 'edited' }),
      { type: 'submit', form: edited },
    );
    expect(resubmitted.proposal).toEqual(edited);
  });

  it('ignores a second submit while one is pending', () => {
    const pending = instanceSaveReducer(idle, {
      type: 'submit',
      form: lowered,
    });
    expect(instanceSaveReducer(pending, { type: 'submit', form: edited })).toBe(
      pending,
    );
  });

  it('clears the proposal after a successful save', () => {
    const pending = instanceSaveReducer(idle, {
      type: 'submit',
      form: lowered,
    });
    expect(
      instanceSaveReducer(pending, {
        type: 'result',
        outcome: { status: 'ok' },
      }),
    ).toEqual({ outcome: { status: 'ok' }, proposal: null, pending: false });
  });
});
