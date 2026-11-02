import { UNKNOWN_ERROR_CODE } from '../constants.ts';
import { safeErrorDiagnosticSchema, safeErrorCauseSchema } from '../schemas.ts';
import type { SafeErrorDiagnostic } from '../types.ts';

export function safeErrorDiagnostic(error: unknown): SafeErrorDiagnostic {
  const diagnostic: SafeErrorDiagnostic = safeErrorDiagnosticSchema.safeParse(
    error,
  ).data ?? {
    name: 'Error',
    code: UNKNOWN_ERROR_CODE,
  };
  if (diagnostic.code !== UNKNOWN_ERROR_CODE) return diagnostic;
  const cause = safeErrorCauseSchema.safeParse(error).data?.cause;
  return { ...diagnostic, code: cause?.code ?? UNKNOWN_ERROR_CODE };
}
