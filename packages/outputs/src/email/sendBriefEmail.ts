import { briefHtml } from '../brief/briefHtml.ts';
import { briefText } from '../brief/briefText.ts';
import type { Brief, EmailOptions, SmtpConfig } from '../types.ts';
import { sendEmail } from './sendEmail.ts';

export async function sendBriefEmail(
  smtp: SmtpConfig,
  brief: Brief,
  options: EmailOptions,
): Promise<void> {
  await sendEmail(
    smtp,
    {
      subject: `${brief.project.name} · ${brief.date}`,
      text: briefText(brief),
      html: briefHtml(brief),
    },
    options,
  );
}
