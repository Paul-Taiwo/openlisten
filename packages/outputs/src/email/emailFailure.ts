import {
  SMTP_AUTH_CODES,
  SMTP_AUTH_REJECTION,
  SMTP_ERROR_CODES,
  SMTP_REJECTION_MIN,
} from '../constants.ts';
import { OutputRejectedError } from '../http/outputRejectedError.ts';
import { smtpErrorSchema } from '../schemas.ts';

export function emailFailure(error: unknown): Error {
  const parsed = smtpErrorSchema.safeParse(error);
  const code = parsed.success ? parsed.data.code : undefined;
  const responseCode = parsed.success ? parsed.data.responseCode : undefined;
  if (
    (responseCode !== undefined && responseCode >= SMTP_REJECTION_MIN) ||
    (responseCode === undefined &&
      code !== undefined &&
      SMTP_AUTH_CODES.has(code))
  ) {
    return new OutputRejectedError(responseCode ?? SMTP_AUTH_REJECTION, {
      cause: null,
      protocol: 'SMTP',
    });
  }
  const safeCode =
    code !== undefined && SMTP_ERROR_CODES.has(code) ? code : 'SMTP_FAILURE';
  return new Error(
    `Email delivery failed (${safeCode}${responseCode === undefined ? '' : ` ${String(responseCode)}`})`,
  );
}
