import { briefHtml } from '../brief/briefHtml.ts';
import { briefText } from '../brief/briefText.ts';
import { SMTP_PARTIAL_REJECTION } from '../constants.ts';
import { OutputRejectedError } from '../http/outputRejectedError.ts';
import { smtpResultSchema } from '../schemas.ts';
import type { Brief, EmailOptions, SmtpConfig } from '../types.ts';
import { createEmailTransport } from './createEmailTransport.ts';
import { emailFailure } from './emailFailure.ts';

export async function sendBriefEmail(
  smtp: SmtpConfig,
  brief: Brief,
  options: EmailOptions,
): Promise<void> {
  const transport =
    options.transport ??
    createEmailTransport(smtp, options.timeoutMs, options.network);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      transport.sendMail({
        from: smtp.from,
        to: smtp.to,
        subject: `${brief.project.name} · ${brief.date}`.replace(
          /[\r\n]/g,
          ' ',
        ),
        text: briefText(brief),
        html: briefHtml(brief),
        disableFileAccess: true,
        disableUrlAccess: true,
      }),
      new Promise<never>((resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Email delivery timed out'));
        }, options.timeoutMs);
      }),
    ]);
    const delivered = smtpResultSchema.parse(result);
    if (delivered.rejected.length > 0) {
      throw new OutputRejectedError(SMTP_PARTIAL_REJECTION, {
        cause: null,
        protocol: 'SMTP',
      });
    }
  } catch (error) {
    if (error instanceof OutputRejectedError) throw error;
    throw emailFailure(error);
  } finally {
    clearTimeout(timer);
    transport.close();
  }
}
