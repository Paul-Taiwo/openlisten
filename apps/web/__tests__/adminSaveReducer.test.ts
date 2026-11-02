import { describe, expect, it } from 'vitest';

import { adminSaveReducer } from '../lib/admin/adminSaveReducer.ts';
import type { AdminForm, AdminSaveState } from '../lib/types.ts';

const idle: AdminSaveState = {
  outcome: null,
  proposal: null,
  pending: false,
};
const lowered: AdminForm = {
  section: 'packs',
  available: [],
};
const edited: AdminForm = { section: 'packs', available: ['ng'] };
const confirm = {
  status: 'confirm',
  impact: { kind: 'packs', projects: 2 },
} as const;

describe('adminSaveReducer', () => {
  it('keeps the exact proposal the confirmation described', () => {
    const asked = adminSaveReducer(
      adminSaveReducer(idle, { type: 'submit', form: lowered }),
      { type: 'result', outcome: confirm },
    );
    expect(asked).toEqual({
      outcome: confirm,
      proposal: lowered,
      pending: false,
    });
  });

  it('drops the confirmation and its proposal when the form is edited', () => {
    const asked = adminSaveReducer(
      adminSaveReducer(idle, { type: 'submit', form: lowered }),
      { type: 'result', outcome: confirm },
    );
    expect(adminSaveReducer(asked, { type: 'edited' })).toEqual(idle);
    const resubmitted = adminSaveReducer(
      adminSaveReducer(asked, { type: 'edited' }),
      { type: 'submit', form: edited },
    );
    expect(resubmitted.proposal).toEqual(edited);
  });

  it('ignores a second submit while one is pending', () => {
    const pending = adminSaveReducer(idle, {
      type: 'submit',
      form: lowered,
    });
    expect(adminSaveReducer(pending, { type: 'submit', form: edited })).toBe(
      pending,
    );
  });

  it('clears the proposal after a successful save', () => {
    const pending = adminSaveReducer(idle, {
      type: 'submit',
      form: lowered,
    });
    expect(
      adminSaveReducer(pending, {
        type: 'result',
        outcome: { status: 'ok' },
      }),
    ).toEqual({ outcome: { status: 'ok' }, proposal: null, pending: false });
  });
});
