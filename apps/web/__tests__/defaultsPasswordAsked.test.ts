import { describe, expect, it } from 'vitest';

import { defaultsPasswordAsked } from '../lib/settings/defaultsPasswordAsked.ts';
import type { DefaultsData } from '../lib/types.ts';

const data: DefaultsData = {
  revision: 1,
  values: { X_MONTHLY_CAP_USD: '4', LLM_MONTHLY_BUDGET_USD: '5' },
  effective: { X_MONTHLY_CAP_USD: '4', LLM_MONTHLY_BUDGET_USD: '5' },
  inherited: { X_MONTHLY_CAP_USD: '10', LLM_MONTHLY_BUDGET_USD: '5' },
  stored: ['X_MONTHLY_CAP_USD'],
  limitHelp: {},
  zones: [],
};

describe('defaultsPasswordAsked', () => {
  it('asks when clearing a lower override inherits a higher default', () => {
    expect(
      defaultsPasswordAsked(
        { ...data.values, X_MONTHLY_CAP_USD: '' },
        data,
        null,
      ),
    ).toBe(true);
  });

  it('does not ask for unchanged or lower caps, or a cleared cap that inherits the same', () => {
    expect(defaultsPasswordAsked(data.values, data, null)).toBe(false);
    expect(
      defaultsPasswordAsked(
        { ...data.values, X_MONTHLY_CAP_USD: '3' },
        data,
        null,
      ),
    ).toBe(false);
    expect(
      defaultsPasswordAsked(
        { ...data.values, LLM_MONTHLY_BUDGET_USD: '' },
        data,
        null,
      ),
    ).toBe(false);
  });

  it('asks for an explicit raise and whenever the server asked for the password', () => {
    expect(
      defaultsPasswordAsked(
        { ...data.values, LLM_MONTHLY_BUDGET_USD: '9' },
        data,
        null,
      ),
    ).toBe(true);
    expect(defaultsPasswordAsked(data.values, data, 'password')).toBe(true);
  });
});
