import { z } from 'zod';

/**
 * Email templates as typed functions (D7-1: no React Email dependency). Every interpolated value is
 * HTML-escaped; single-line values refuse control characters (header/content injection, threat T15);
 * variables are validated with Zod at render time, so a missing or malformed variable fails the send
 * instead of producing a broken email. Each template has an HTML and a plain-text version.
 */

export const TEMPLATE_KEYS = ['system_notice', 'invitation', 'marketing_campaign'] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface RenderContext {
  /** Absolute application origin (NEXT_PUBLIC_APP_URL); links must point here. */
  appUrl: string;
  /** Monitored support/reply-to address shown in the footer (optional). */
  supportEmail?: string;
}

// Control, line/paragraph separators, zero-width and bidi-override characters (review MN-4).
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
const CONTROL_EXCEPT_NEWLINE =
  /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
// Names come from tenants and are shown as plain text: links in them would look like ours (D7-17).
const LOOKS_LIKE_URL = /:\/\/|www\./i;

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !CONTROL.test(v), 'control characters are not allowed');
const name = (max: number) => line(max).refine((v) => !LOOKS_LIKE_URL.test(v), 'links are not allowed');
const paragraph = (max: number) =>
  z
    .string()
    .transform((v) => v.replace(/\r\n?/g, '\n'))
    .pipe(
      z
        .string()
        .trim()
        .min(1)
        .max(max)
        .refine((v) => !CONTROL_EXCEPT_NEWLINE.test(v), 'control characters are not allowed'),
    );

export const templateSchemas = {
  system_notice: z.object({
    heading: line(120),
    message: paragraph(2000),
    businessName: name(120).optional(),
    reportPath: z
      .string()
      .max(300)
      .regex(
        /^\/app\/[a-z0-9-]+\/analytics\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}(?:&branch=[0-9a-f-]{36})?$/,
      )
      .optional(),
  }),
  marketing_campaign: z.object({
    heading: line(120),
    message: paragraph(1800),
    businessName: name(120),
    unsubscribeToken: z.uuid(),
  }),
  invitation: z.object({
    businessName: name(120),
    inviterName: name(120),
    roleName: name(80),
    acceptUrl: z.url({ protocol: /^https?$/ }).max(2000),
    expiresAt: z.iso.datetime({ offset: true }),
    recipientFirstName: name(80).optional(),
    personalMessage: paragraph(500).optional(),
  }),
} satisfies Record<TemplateKey, z.ZodType>;

export type TemplateVariables<K extends TemplateKey> = z.input<(typeof templateSchemas)[K]>;

export class TemplateRenderError extends Error {
  constructor(readonly code: 'unknown_template' | 'unsupported_template_version' | 'invalid_variables') {
    super(code);
    this.name = 'TemplateRenderError';
  }
}

/** HTML-escapes text for element content and double-quoted attributes. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Escaped text with line breaks preserved. */
function escapeMultiline(value: string): string {
  return escapeHtml(value).replace(/\n/g, '<br />');
}

/** Subjects are single-line; anything that slipped through is collapsed, never passed to a header. */
function subjectLine(value: string): string {
  const collapsed = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
  // Cut by code points so a surrogate pair (emoji) is never split.
  return Array.from(collapsed).slice(0, 200).join('');
}

const KARACHI_DATE = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Karachi',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

export function formatKarachiDateTime(iso: string): string {
  return `${KARACHI_DATE.format(new Date(iso))} (Pakistan time)`;
}

const SECURITY_LINE = 'ServiceOps will never ask for your password by email.';

function layout(opts: {
  preheader: string;
  heading: string;
  bodyHtml: string;
  footerName?: string;
  ctx: RenderContext;
}) {
  const footerName = opts.footerName ? `${escapeHtml(opts.footerName)} · ` : '';
  const support = opts.ctx.supportEmail
    ? ` Questions? Contact <a href="mailto:${escapeHtml(opts.ctx.supportEmail)}" style="color:#087f78">${escapeHtml(opts.ctx.supportEmail)}</a>.`
    : '';
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escapeHtml(opts.heading)}</title></head>
<body style="margin:0;padding:0;background:#f7f9fa;font-family:Inter,-apple-system,'Segoe UI',Arial,sans-serif;color:#172b39">
<span style="display:none;max-height:0;overflow:hidden">${escapeHtml(opts.preheader)}</span>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f9fa;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border:1px solid #e5ebee;border-radius:14px">
<tr><td style="background:#101e30;border-radius:14px 14px 0 0;padding:18px 28px;color:#ffffff;font-size:18px;font-weight:800;letter-spacing:-0.5px">ServiceOps</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 14px;font-size:20px;letter-spacing:-0.4px;color:#172b39">${escapeHtml(opts.heading)}</h1>
${opts.bodyHtml}
<p style="margin:24px 0 0;font-size:12px;line-height:1.6;color:#72808d">${escapeHtml(SECURITY_LINE)}${support}</p>
</td></tr>
<tr><td style="border-top:1px solid #edf1f2;padding:14px 28px;font-size:11px;color:#91a0a9">${footerName}Sent by ServiceOps</td></tr>
</table></td></tr></table>
</body></html>`;
}

function textFooter(ctx: RenderContext, businessName?: string) {
  const lines = ['', '--', SECURITY_LINE];
  if (ctx.supportEmail) lines.push(`Questions? Contact ${ctx.supportEmail}.`);
  lines.push(businessName ? `${businessName} · Sent by ServiceOps` : 'Sent by ServiceOps');
  return lines.join('\n');
}

const P = 'margin:0 0 14px;font-size:14px;line-height:1.6;color:#172b39';

function renderSystemNotice(
  v: z.output<(typeof templateSchemas)['system_notice']>,
  ctx: RenderContext,
): RenderedEmail {
  const reportUrl = v.reportPath ? new URL(v.reportPath, ctx.appUrl).href : null;
  return {
    subject: subjectLine(v.heading),
    html: layout({
      preheader: v.heading,
      heading: v.heading,
      bodyHtml: `<p style="${P}">${escapeMultiline(v.message)}</p>${reportUrl ? `<p style="${P}"><a href="${escapeHtml(reportUrl)}">Open secure report</a></p>` : ''}`,
      footerName: v.businessName,
      ctx,
    }),
    text: [
      v.heading,
      '',
      v.message,
      ...(reportUrl ? ['Open secure report: ' + reportUrl] : []),
      textFooter(ctx, v.businessName),
    ].join('\n'),
  };
}

function renderInvitation(
  v: z.output<(typeof templateSchemas)['invitation']>,
  ctx: RenderContext,
): RenderedEmail {
  // Links may only point at this application (an invitation link elsewhere would be phishing).
  if (new URL(v.acceptUrl).origin !== new URL(ctx.appUrl).origin)
    throw new TemplateRenderError('invalid_variables');
  const expires = formatKarachiDateTime(v.expiresAt);
  const greeting = v.recipientFirstName ? `Hello ${v.recipientFirstName},` : 'Hello,';
  const intro = `${v.inviterName} invited you to join ${v.businessName} on ServiceOps as ${v.roleName}.`;
  const message = v.personalMessage
    ? `<p style="margin:0 0 6px;font-size:12px;color:#72808d">Message from ${escapeHtml(v.inviterName)}:</p>
<blockquote style="margin:0 0 16px;padding:10px 14px;border-left:3px solid #087f78;background:#f0faf6;font-size:13px;line-height:1.6;color:#172b39">${escapeMultiline(v.personalMessage)}</blockquote>`
    : '';
  const bodyHtml = `<p style="${P}">${escapeHtml(greeting)}</p>
<p style="${P}">${escapeHtml(intro)}</p>
<p style="margin:22px 0"><a href="${escapeHtml(v.acceptUrl)}" style="display:inline-block;background:#087f78;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 20px;border-radius:8px">Accept invitation</a></p>
<p style="margin:0 0 14px;font-size:12px;line-height:1.6;color:#72808d">This invitation expires on ${escapeHtml(expires)}. If the button does not work, copy this link into your browser:<br /><span style="word-break:break-all;color:#087f78">${escapeHtml(v.acceptUrl)}</span></p>
${message}<p style="margin:0;font-size:12px;line-height:1.6;color:#72808d">If you were not expecting this invitation, you can ignore this email.</p>`;
  const text = [
    greeting,
    '',
    intro,
    '',
    `Accept the invitation: ${v.acceptUrl}`,
    `This invitation expires on ${expires}.`,
    // The personal message comes after the real link and every line is quoted, so text in it can't
    // pass for our own link line (review MN-4).
    ...(v.personalMessage
      ? ['', `Message from ${v.inviterName}:`, ...v.personalMessage.split('\n').map((l) => `> ${l}`)]
      : []),
    '',
    'If you were not expecting this invitation, you can ignore this email.',
    textFooter(ctx, v.businessName),
  ].join('\n');
  return {
    subject: subjectLine(`You're invited to join ${v.businessName} on ServiceOps`),
    html: layout({
      preheader: intro,
      heading: `Join ${v.businessName}`,
      bodyHtml,
      footerName: v.businessName,
      ctx,
    }),
    text,
  };
}

/** Current version of each template; stored on the outbox row (`template_version`). */
export const TEMPLATE_VERSIONS: Record<TemplateKey, number> = {
  system_notice: 1,
  invitation: 1,
  marketing_campaign: 1,
};

export function isTemplateKey(value: string): value is TemplateKey {
  return (TEMPLATE_KEYS as readonly string[]).includes(value);
}

/** Validates the variables and renders subject, HTML and text. Throws TemplateRenderError. */
export function renderTemplate(
  type: string,
  version: number,
  variables: unknown,
  ctx: RenderContext,
): RenderedEmail {
  if (!isTemplateKey(type)) throw new TemplateRenderError('unknown_template');
  if (version !== TEMPLATE_VERSIONS[type]) throw new TemplateRenderError('unsupported_template_version');
  if (type === 'system_notice') {
    const parsed = templateSchemas.system_notice.safeParse(variables);
    if (!parsed.success) throw new TemplateRenderError('invalid_variables');
    return renderSystemNotice(parsed.data, ctx);
  }
  if (type === 'marketing_campaign') {
    const parsed = templateSchemas.marketing_campaign.safeParse(variables);
    if (!parsed.success) throw new TemplateRenderError('invalid_variables');
    const v = parsed.data;
    const unsubscribe = new URL('/api/campaigns/unsubscribe?token=' + v.unsubscribeToken, ctx.appUrl).href;
    return {
      subject: subjectLine(v.heading),
      html: layout({
        preheader: 'Marketing message from ' + v.businessName,
        heading: v.heading,
        bodyHtml:
          '<p style="' +
          P +
          '">' +
          escapeHtml(v.businessName) +
          ' · Marketing message</p><p style="' +
          P +
          '">' +
          escapeMultiline(v.message) +
          '</p><p><a href="' +
          escapeHtml(unsubscribe) +
          '">Unsubscribe from marketing emails</a></p>',
        footerName: v.businessName,
        ctx,
      }),
      text: [
        v.heading,
        v.businessName + ' · Marketing message',
        '',
        v.message,
        '',
        'Unsubscribe: ' + unsubscribe,
        textFooter(ctx, v.businessName),
      ].join('\n'),
    };
  }
  const parsed = templateSchemas.invitation.safeParse(variables);
  if (!parsed.success) throw new TemplateRenderError('invalid_variables');
  return renderInvitation(parsed.data, ctx);
}
