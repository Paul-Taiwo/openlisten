import { describe, expect, it } from 'vitest';

import { heldNote } from '../lib/settings/heldNote.ts';
import type { DefaultsData } from '../lib/types.ts';

const data: DefaultsData = {
  revision: 1,
  values: { X_MONTHLY_CAP_USD: '150', BRIEF_TIME: '08:00' },
  effective: { X_MONTHLY_CAP_USD: '100', BRIEF_TIME: '08:00' },
  inherited: {},
  stored: ['X_MONTHLY_CAP_USD', 'BRIEF_TIME'],
  limitHelp: {},
  zones: [],
};

describe('heldNote', () => {
  it('names a stored number the instance limit holds lower', () => {
    expect(heldNote(data, 'X_MONTHLY_CAP_USD')).toBe(
      'Saved as 150. The instance limit holds it at 100.',
    );
  });

  it('says nothing for a text value or one the limit leaves alone', () => {
    expect(heldNote(data, 'BRIEF_TIME')).toBeNull();
    expect(
      heldNote(
        { ...data, effective: { ...data.effective, X_MONTHLY_CAP_USD: '150' } },
        'X_MONTHLY_CAP_USD',
      ),
    ).toBeNull();
  });
});
