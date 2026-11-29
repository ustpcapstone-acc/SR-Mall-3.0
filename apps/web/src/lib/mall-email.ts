/**
 * Emails that are not plain notifications (receipts, decisions, codes): the same
 * layout as lib/notify.ts, as HTML and plain text. Server-only. Callers decide
 * who may receive it and catch errors.
 */
import { buildNotificationEmail, buildNotificationText, type NotificationEmail } from "@/lib/email-template";
import { sendGmail } from "@/lib/gmail";
import { emailBaseUrl } from "@/utils/get-base-url";

export async function sendMallEmail(
  to: string,
  subject: string,
  email: Omit<NotificationEmail, "siteUrl">,
  /** Hidden recipients, for a message to many people at once. */
  bcc?: string[],
) {
  const siteUrl = emailBaseUrl();
  // App paths ("/tenantdashboard") become links that open on any device.
  const link = email.link?.startsWith("/") ? `${siteUrl}${email.link}` : email.link;
  const full = { ...email, link, siteUrl };
  return sendGmail({ to, bcc, subject, html: buildNotificationEmail(full), text: buildNotificationText(full) });
}
