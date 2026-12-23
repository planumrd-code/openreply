import { createTransport } from "nodemailer";
import { getBaseUrl } from "@/lib/env";
import { getI18n } from "@/lib/i18n/server";
import { CODE_TTL_MINUTES } from "@/lib/login/email-code";

/**
 * Emails the code. Setting EMAIL_SERVER uses your own SMTP server, for
 * self-hosters who do not want a third-party mail service; Resend is the default.
 */
export async function sendLoginCode(to: string, code: string): Promise<void> {
  const { t } = await getI18n();
  const from = process.env.EMAIL_FROM ?? "OpenReply <login@example.com>";
  const host = new URL(getBaseUrl()).host;
  const subject = t("{code} is your sign-in code", { code });
  const intro = t("Your code to sign in to {host}:", { host });
  const note = t(
    "It expires in {minutes} minutes. If you did not ask for it, ignore this email and do not share the code.",
    { minutes: CODE_TTL_MINUTES }
  );
  const text = `${intro}\n\n${code}\n\n${note}`;
  const html = `<div style="font-family:sans-serif;max-width:420px;margin:0 auto;padding:24px;color:#22221f"><p>${intro}</p><p style="font-size:34px;font-weight:700;letter-spacing:8px;margin:24px 0">${code}</p><p style="color:#62625e;font-size:14px">${note}</p></div>`;

  if (process.env.EMAIL_SERVER) {
    await createTransport(process.env.EMAIL_SERVER).sendMail({
      from,
      to,
      subject,
      text,
      html,
    });
    return;
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY ?? ""}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to, subject, text, html }),
  });
  if (!response.ok) {
    throw new Error(`Resend error ${response.status}: ${await response.text()}`);
  }
}
