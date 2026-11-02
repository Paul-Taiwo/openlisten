import { escapeHtml } from '../text/escapeHtml.ts';
import type { ResetMail } from '@openlisten/core';

import type { EmailOptions, SmtpConfig } from '../types.ts';
import { sendEmail } from './sendEmail.ts';

export async function sendResetEmail(
  smtp: SmtpConfig,
  mail: Pick<ResetMail, 'link' | 'expiresAt'>,
  options: EmailOptions,
): Promise<void> {
  const expires = mail.expiresAt.toUTCString();
  await sendEmail(
    smtp,
    {
      subject: 'Reset your Openlisten password',
      text: `Open this link to choose a new Openlisten password:\n\n${mail.link}\n\nIt works once, until ${expires}. If you didn't ask for this, ignore this email.\n`,
      html: `<p>Open this link to choose a new Openlisten password:</p><p><a href="${escapeHtml(mail.link)}">Reset your password</a></p><p>It works once, until ${escapeHtml(expires)}. If you didn't ask for this, ignore this email.</p>`,
    },
    options,
  );
}
