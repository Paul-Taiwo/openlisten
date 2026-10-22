import { describe, expect, it } from 'vitest';

import { safeErrorDiagnostic } from '../src/logger/safeErrorDiagnostic.ts';

describe('safeErrorDiagnostic', () => {
  it('keeps only a known name and technical code', () => {
    const error = Object.assign(new Error('invented-secret-message'), {
      name: 'DrizzleQueryError',
      code: '23505',
      query: 'invented-secret-query',
      params: ['invented-secret-param'],
      cause: new Error('invented-secret-cause'),
    });
    expect(safeErrorDiagnostic(error)).toEqual({
      name: 'DrizzleQueryError',
      code: '23505',
    });
    expect(JSON.stringify(safeErrorDiagnostic(error))).not.toContain(
      'invented-secret',
    );
  });
  it('takes only one allowlisted cause code without exposing or traversing its contents', () => {
    const error = new Error('invented outer query', {
      cause: Object.assign(new Error('invented secret params'), {
        code: '23505',
        params: ['invented password'],
      }),
    });
    expect(safeErrorDiagnostic(error)).toEqual({
      name: 'Error',
      code: '23505',
    });
    expect(JSON.stringify(safeErrorDiagnostic(error))).not.toContain(
      'invented',
    );
    expect(
      safeErrorDiagnostic(
        new Error('outer', {
          cause: new Error('middle', { cause: { code: '23505' } }),
        }),
      ),
    ).toEqual({ name: 'Error', code: 'unknown' });
    expect(
      safeErrorDiagnostic(
        new Error('outer', { cause: { code: 'EINVENTEDSECRET' } }),
      ),
    ).toEqual({ name: 'Error', code: 'unknown' });
  });

  it('refuses arbitrary name/code content and accepts a known filesystem code', () => {
    expect(
      safeErrorDiagnostic({ name: 'invented-secret', code: 'EINVENTEDSECRET' }),
    ).toEqual({ name: 'Error', code: 'unknown' });
    expect(safeErrorDiagnostic({ name: 'Error', code: 'ENOENT' })).toEqual({
      name: 'Error',
      code: 'ENOENT',
    });
    expect(safeErrorDiagnostic('invented-secret')).toEqual({
      name: 'Error',
      code: 'unknown',
    });
  });
});
