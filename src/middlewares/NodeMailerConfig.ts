import sgMail from "@sendgrid/mail";
import nodemailer from "nodemailer";
import "dotenv/config";

const mailpitHost = "srv-captain--cto-p0-mail";
const stagingSmtp = process.env.MAIL_TRANSPORT === "staging-smtp";
const isStaging =
  process.env.NODE_ENV === "staging" ||
  process.env.DB_NAME === "cto01_staging" ||
  process.env.SMTP_HOST === mailpitHost;

// Staging must never fall back to the real delivery provider.
if (isStaging && !stagingSmtp) {
  throw new Error("Staging requires MAIL_TRANSPORT=staging-smtp");
}
if (stagingSmtp && (
  process.env.NODE_ENV !== "staging" ||
  process.env.DB_NAME !== "cto01_staging" ||
  process.env.SMTP_HOST !== mailpitHost ||
  process.env.SMTP_PORT !== "1025"
)) {
  throw new Error("Staging SMTP requires the isolated staging database and mail capture service");
}

const capture = stagingSmtp ? nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: 1025,
  secure: false,
  ignoreTLS: true,
  connectionTimeout: 5000,
  greetingTimeout: 5000,
  socketTimeout: 10000,
}) : undefined;

const resend = process.env.MAIL_TRANSPORT === "resend";
const resendKey = process.env.RESEND_API_KEY?.trim();
const resendFrom = process.env.EMAIL_USER?.trim();
const resendContact = process.env.CONTACT_EMAIL_TO?.trim();
const validEmail = /^[^@\s,<>]+@[^@\s,<>]+\.[^@\s,<>]+$/i;
if (resend && (
  process.env.NODE_ENV !== "production" ||
  !resendKey?.startsWith("re_") ||
  !resendFrom || !validEmail.test(resendFrom) ||
  !resendContact || !validEmail.test(resendContact)
)) {
  throw new Error("Resend transport requires explicit non-staging configuration");
}
if (!stagingSmtp && !resend) sgMail.setApiKey(process.env.SENDGRID_API_KEY as string);

// Production runs on Node 24, while the repository retains older Node type definitions.
declare const fetch: (url: string, init: {
  method: string;
  headers: Record<string, string>;
  body: string;
  redirect: "error";
  signal: AbortSignal;
}) => Promise<{ ok: boolean; status: number; body: { cancel(): Promise<void> } | null }>;

type MailMessage = { to: string; from: string; subject: string; text: string; replyTo?: string };

export default {
  async send(message: MailMessage) {
    if (capture) {
      if (!/^[^@\s]+@example\.test$/i.test(message.to)) {
        throw new Error("Staging SMTP only accepts synthetic example.test recipients");
      }
      return capture.sendMail(message);
    }
    if (resend) {
      if (message.from !== resendFrom) throw new Error("Unexpected Resend sender");
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: "Bearer " + resendKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: resendFrom,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          ...(message.replyTo && { reply_to: message.replyTo }),
        }),
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      }).catch(() => { throw new Error("Email provider connection failed"); });
      if (response.body) await response.body.cancel().catch((): void => {});
      if (!response.ok) throw new Error("Email provider rejected the request (HTTP " + response.status + ")");
      return;
    }
    return sgMail.send(message);
  },
};
