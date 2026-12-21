/**
 * The one HTML layout every SR Mall email uses (notifications through
 * lib/notify.ts, the others through lib/mall-email.ts).
 *
 * It follows the app's look: a plain card with a thin border, serif headings,
 * sentence case and one brand-red button. Email clients only understand simple
 * HTML, so it is table based with inline styles, a hidden preview line and a
 * plain link under the button in case the button is blocked.
 * All text is escaped, names, reasons and chat excerpts come from users.
 */

const BRAND = "#BE1E2D";
const INK = "#171717";
const TEXT = "#404040";
const MUTED = "#6b6b6b";
const LINE = "#e5e5e5";
const SOFT = "#f6f6f7";
const SANS = "Inter,'Segoe UI',Helvetica,Arial,sans-serif";
const SERIF = "'Source Serif 4',Georgia,'Times New Roman',serif";

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Button text from where the link goes. */
export function defaultCtaLabel(link?: string) {
  if (!link) return "Open SR Mall";
  if (/messenger|chat=open/.test(link)) return "Reply to message";
  if (/bookings\?tab=reservation|available-spaces/.test(link)) return "View reservation";
  if (/bookings/.test(link)) return "Review request";
  if (/tenantdashboard\/payments|tenant-monitoring/.test(link)) return "View payments";
  if (/ad-scheduler|ad-promo-manager/.test(link)) return "View campaign";
  if (/feedback-reviews|user-management/.test(link)) return "View reviews";
  if (/lost-and-found|public-view-cms/.test(link)) return "View item";
  if (/tenantdashboard/.test(link)) return "Open my dashboard";
  if (/admindashboard/.test(link)) return "Open admin dashboard";
  return "Open SR Mall";
}

export interface NotificationEmail {
  /** Short line above the title saying what kind of email it is, e.g. "New message" */
  eyebrow?: string;
  title: string;
  /** Plain text. A blank line starts a new paragraph. */
  message: string;
  /** Facts shown as a small table, e.g. ["Amount due", "PHP 3,000.00"]. Empty values are left out. */
  details?: [string, string | null | undefined][];
  /** Something written by a person, e.g. the reason for a decision. */
  note?: { label: string; text: string | null | undefined } | null;
  /** A one-time code, shown large. */
  code?: string;
  /** A quoted block, e.g. the chat message itself. */
  quote?: { author: string; text: string } | null;
  /** A receipt drawn as a cheque (stub and body). Only receipts pass this; it changes the look, not the facts. */
  cheque?: ChequeBlock | null;
  /** Smaller text after the button, e.g. how long a code works. */
  footnote?: string;
  /** Absolute URL for the button. */
  link?: string;
  ctaLabel?: string;
  /** Absolute URL to the recipient's notification settings. */
  settingsUrl?: string;
  /** Absolute URL of the site (header and footer link). */
  siteUrl?: string;
}

export interface ChequeBlock {
  title: string;
  number: string;
  date: string;
  /** Stub rows, label then value. Empty values are left out. */
  stub: [string, string | null | undefined][];
  receivedFrom: string;
  amount: string;
  words: string;
  forText: string;
  code: string;
}

const lines = (value: string) => escapeHtml(value).replace(/\n/g, "<br/>");
const shownDetails = (e: NotificationEmail) => (e.details ?? []).filter((d): d is [string, string] => Boolean(d[1]?.trim()));

/** A block inside the card, with the usual side padding. */
const block = (html: string, top = 20) => `<tr><td style="padding:${top}px 32px 0;">${html}</td></tr>`;

const box = (html: string) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SOFT};border-radius:8px;"><tr><td style="padding:14px 16px;">${html}</td></tr></table>`;

const labelled = (label: string, text: string) =>
  box(
    `<div style="font-size:13px;color:${MUTED};margin-bottom:4px;">${escapeHtml(label)}</div>` +
      `<div style="font-size:15px;line-height:1.55;color:${INK};word-break:break-word;">${lines(text)}</div>`,
  );

/** The cheque-style receipt block: the stub on the left, the cheque body on the right. */
function chequeHtml(c: ChequeBlock) {
  const label = (t: string) => `<div style="font-size:11px;color:${MUTED};">${escapeHtml(t)}</div>`;
  const ruled = (t: string) =>
    `<div style="font-size:14px;color:${INK};border-bottom:1px solid #b5b5b5;padding:2px 0 3px;word-break:break-word;">${escapeHtml(t)}</div>`;
  const stub = c.stub
    .filter((d): d is [string, string] => Boolean(d[1]?.trim()))
    .map(([l, v]) => `<div style="margin-top:10px;">${label(l)}<div style="font-size:13px;font-weight:600;color:${INK};word-break:break-word;">${escapeHtml(v)}</div></div>`)
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #b5b5b5;border-radius:8px;border-collapse:separate;background:#fcfbf8;">
  <tr>
    <td valign="top" width="150" style="width:150px;padding:14px;background:#f5f4f0;border-right:2px dashed #b5b5b5;border-radius:8px 0 0 8px;">
      <div style="font-family:${SERIF};font-size:15px;font-weight:700;color:${BRAND};">SR Mall</div>${stub}
    </td>
    <td valign="top" style="padding:14px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td valign="top" style="font-size:12px;color:${MUTED};">SR Mall management office</td>
        <td valign="top" align="right" style="font-size:13px;font-weight:700;letter-spacing:1px;color:${INK};">${escapeHtml(c.title)}<div style="font-size:11px;font-weight:400;letter-spacing:0;color:${MUTED};">No. ${escapeHtml(c.number)}</div><div style="display:inline-block;margin-top:4px;border:1px solid #b5b5b5;border-radius:4px;padding:2px 6px;font-size:11px;font-weight:400;letter-spacing:0;color:${INK};">${escapeHtml(c.date)}</div></td>
      </tr></table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;"><tr>
        <td valign="bottom" style="padding-right:10px;">${label("Received from")}${ruled(c.receivedFrom)}</td>
        <td valign="bottom" align="right" style="white-space:nowrap;"><div style="display:inline-block;border:2px solid ${INK};border-radius:4px;padding:5px 10px;font-size:16px;font-weight:700;color:${INK};">${escapeHtml(c.amount)}</div></td>
      </tr></table>
      <div style="margin-top:10px;">${label("The sum of")}${ruled(c.words)}</div>
      <div style="margin-top:10px;">${label("For")}${ruled(c.forText)}</div>
      <div style="margin-top:12px;font-family:'SF Mono',Consolas,Menlo,monospace;font-size:11px;letter-spacing:2px;color:${MUTED};word-break:break-word;">${escapeHtml(c.code)}</div>
    </td>
  </tr>
</table>`;
}

export function buildNotificationEmail(e: NotificationEmail) {
  const title = escapeHtml(e.title);
  const preview = escapeHtml(e.quote ? `${e.quote.author}: ${e.quote.text}` : e.message).slice(0, 140);
  const cta = e.ctaLabel || defaultCtaLabel(e.link);

  const paragraphs = e.message
    .split(/\n{2,}/)
    .map((p, i) => `<p style="margin:${i ? 12 : 0}px 0 0;font-size:15px;line-height:1.6;color:${TEXT};">${lines(p)}</p>`)
    .join("");

  const cheque = e.cheque ? block(chequeHtml(e.cheque)) : "";
  const rows = shownDetails(e);
  const details = rows.length
    ? block(
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:8px;border-collapse:separate;">${rows
          .map(([label, value], i) => {
            const border = i ? `border-top:1px solid ${LINE};` : "";
            return `<tr><td valign="top" style="${border}padding:10px 14px;font-size:13px;color:${MUTED};width:38%;">${escapeHtml(label)}</td><td valign="top" style="${border}padding:10px 14px;font-size:14px;font-weight:600;color:${INK};word-break:break-word;">${lines(value)}</td></tr>`;
          })
          .join("")}</table>`,
      )
    : "";

  const code = e.code
    ? block(
        box(
          `<div style="font-family:'SF Mono',Consolas,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:8px;text-align:center;color:${INK};">${escapeHtml(e.code)}</div>`,
        ),
      )
    : "";
  const note = e.note?.text?.trim() ? block(labelled(e.note.label, e.note.text.trim())) : "";
  const quote = e.quote ? block(labelled(`${e.quote.author} wrote`, e.quote.text)) : "";

  const button = e.link
    ? block(
        `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${BRAND}" style="border-radius:8px;">` +
          `<a href="${escapeHtml(e.link)}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;background:${BRAND};">${escapeHtml(cta)}</a>` +
          `</td></tr></table>` +
          `<div style="margin-top:12px;font-size:12px;line-height:1.5;color:${MUTED};">If the button does not work, open this link:<br/><a href="${escapeHtml(e.link)}" style="color:${BRAND};word-break:break-all;">${escapeHtml(e.link)}</a></div>`,
        24,
      )
    : "";
  const footnote = e.footnote ? block(`<p style="margin:0;font-size:13px;line-height:1.6;color:${MUTED};">${lines(e.footnote)}</p>`) : "";

  const settings = e.settingsUrl
    ? `<br/><a href="${escapeHtml(e.settingsUrl)}" style="color:${MUTED};text-decoration:underline;">Manage notification settings</a>`
    : "";
  const brand = `<span style="font-family:${SERIF};font-size:20px;font-weight:700;color:${BRAND};">SR Mall</span>`;
  const header = e.siteUrl ? `<a href="${escapeHtml(e.siteUrl)}" style="text-decoration:none;">${brand}</a>` : brand;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background:${SOFT};font-family:${SANS};color:${TEXT};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preview}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SOFT};">
    <tr><td align="center" style="padding:32px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${LINE};border-radius:12px;border-collapse:separate;overflow:hidden;">
        <tr><td style="padding:20px 32px;border-bottom:1px solid ${LINE};">${header}</td></tr>
        <tr><td style="padding:28px 32px 0;">
          ${e.eyebrow ? `<div style="font-size:13px;color:${MUTED};margin-bottom:6px;">${escapeHtml(e.eyebrow)}</div>` : ""}
          <h1 style="margin:0 0 12px;font-family:${SERIF};font-size:22px;line-height:1.3;font-weight:600;color:${INK};">${title}</h1>
          ${paragraphs}
        </td></tr>
        ${code}${cheque}${details}${note}${quote}${button}${footnote}
        <tr><td style="padding:28px 32px 0;"><div style="height:1px;background:${LINE};"></div></td></tr>
        <tr><td style="padding:16px 32px 24px;font-size:12px;line-height:1.7;color:${MUTED};">
          SR Mall Management Office. This is an automated email, replies are not read.${settings}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/** Plain-text version (shown by clients that don't render HTML, and helps deliverability). */
export function buildNotificationText(e: NotificationEmail) {
  return [
    e.eyebrow || null,
    e.title,
    "",
    e.message,
    e.code ? `\nCode: ${e.code}` : null,
    e.cheque ? `\n${e.cheque.title} No. ${e.cheque.number}\nReceived from: ${e.cheque.receivedFrom}\nThe sum of: ${e.cheque.words} (${e.cheque.amount})\nFor: ${e.cheque.forText}` : null,
    shownDetails(e).length ? `\n${shownDetails(e).map(([label, value]) => `${label}: ${value}`).join("\n")}` : null,
    e.note?.text?.trim() ? `\n${e.note.label}: ${e.note.text.trim()}` : null,
    e.quote ? `\n${e.quote.author} wrote: "${e.quote.text}"` : null,
    e.link ? `\n${e.ctaLabel || defaultCtaLabel(e.link)}: ${e.link}` : null,
    e.footnote ? `\n${e.footnote}` : null,
    "",
    "SR Mall Management Office (automated email, replies are not read)",
    e.settingsUrl ? `Manage notification settings: ${e.settingsUrl}` : null,
  ]
    .filter((l) => l !== null)
    .join("\n");
}
