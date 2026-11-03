import { EMAIL_FONT, EMAIL_LOGO_PATH, EMAIL_THEME as T } from '../constants.ts';
import { escapeHtml } from '../text/escapeHtml.ts';
import type { AccountEmailContent } from '../types.ts';

export function accountEmail(content: AccountEmailContent): {
  text: string;
  html: string;
} {
  const url = escapeHtml(content.action.url);
  const host = escapeHtml(new URL(content.action.url).host);
  const logo = escapeHtml(
    new URL(EMAIL_LOGO_PATH, content.action.url).toString(),
  );
  const text = `${content.heading}\n\n${content.body}\n\n${content.action.label}:\n${content.action.url}\n\n${content.note}\n\nOpenlisten · ${new URL(content.action.url).host}\n`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(content.heading)}</title>
<style>
@media (prefers-color-scheme: dark) {
  .ol-canvas { background: ${T.darkCanvas} !important; }
  .ol-card { background: ${T.darkPaper} !important; border-color: ${T.darkLine} !important; }
  .ol-ink { color: ${T.darkInk} !important; }
  .ol-muted { color: ${T.darkMuted} !important; }
  .ol-rule { border-color: ${T.darkLine} !important; }
  .ol-link { color: ${T.darkAccent} !important; }
}
@media (max-width: 600px) {
  .ol-card-pad { padding: 28px 22px !important; }
}
</style>
</head>
<body class="ol-canvas" style="margin:0;padding:0;background:${T.canvas};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(content.preheader)}</div>
<table role="presentation" class="ol-canvas" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${T.canvas};">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
<tr><td style="padding:0 4px 20px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="28" height="28" valign="middle" style="width:28px;height:28px;"><img src="${logo}" width="28" height="28" alt="" style="display:block;width:28px;height:28px;border:0;border-radius:8px;"></td>
<td class="ol-ink" style="padding-left:10px;font-family:${EMAIL_FONT};font-size:17px;font-weight:600;color:${T.ink};">Openlisten</td>
</tr></table>
</td></tr>
<tr><td class="ol-card ol-card-pad" style="background:${T.paper};border:1px solid ${T.line};border-radius:14px;padding:36px 36px 32px;">
<h1 class="ol-ink" style="margin:0 0 12px;font-family:${EMAIL_FONT};font-size:22px;line-height:1.3;font-weight:600;color:${T.ink};">${escapeHtml(content.heading)}</h1>
<p class="ol-ink" style="margin:0 0 28px;font-family:${EMAIL_FONT};font-size:15px;line-height:1.6;color:${T.ink};">${escapeHtml(content.body)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="ol-button" style="background:${T.accent};border-radius:9px;">
<a href="${url}" style="display:inline-block;padding:13px 22px;font-family:${EMAIL_FONT};font-size:15px;font-weight:600;line-height:1;color:${T.accentInk};text-decoration:none;border-radius:9px;">${escapeHtml(content.action.label)}</a>
</td></tr></table>
<p class="ol-muted" style="margin:28px 0 0;font-family:${EMAIL_FONT};font-size:13px;line-height:1.6;color:${T.muted};">${escapeHtml(content.note)}</p>
<p class="ol-muted ol-rule" style="margin:24px 0 0;padding-top:20px;border-top:1px solid ${T.line};font-family:${EMAIL_FONT};font-size:12px;line-height:1.6;color:${T.muted};">If the button doesn’t work, paste this link into your browser:<br><a href="${url}" class="ol-link" style="color:${T.accent};word-break:break-all;">${url}</a></p>
</td></tr>
<tr><td class="ol-muted" style="padding:20px 4px 0;font-family:${EMAIL_FONT};font-size:12px;line-height:1.6;color:${T.muted};">Sent by Openlisten at ${host}.</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
  return { text, html };
}
