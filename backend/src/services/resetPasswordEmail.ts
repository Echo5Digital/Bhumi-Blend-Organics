import type { Env } from "../config/env.js";
import { Setting, getSettings } from "../models/Setting.js";
import { withLogo } from "./emailLogo.js";
import { emailDocument, esc, escLines, fill, heroBlock, oneLine, row, GOLD_DARK, INK, MUTED, type RenderContext, type RenderedEmail } from "./emailParts.js";
import type { Mailer } from "./mailer.js";
import type { NewOrderEmailSettings } from "./newOrderEmail.js";
import { RESET_MINUTES } from "./passwordReset.js";
import type { WelcomeCustomer } from "./welcomeEmail.js";

// The "Reset password" email: what a shopper gets after choosing "Forgot your password?" on the login form
// (Settings → Emails → Reset password in the admin). It goes to the address they typed and carries the link where
// they choose a new password. Same look as the other emails (all built from emailParts.ts); the wording follows
// the shop's WooCommerce email. Unlike the others it can't be switched off in the admin: a shopper who has
// forgotten their password would have no other way back in.

export const DEFAULT_RESET_SUBJECT = "Password Reset Request for {site_title}";
export const DEFAULT_RESET_HEADING = "Password Reset Request";

/** The saved settings for this email. It has no recipients (it goes to the shopper) and is always on. */
export async function loadResetPasswordEmail(): Promise<NewOrderEmailSettings> {
  const saved = (await Setting.findById("general").lean())?.resetPasswordEmail;
  return {
    enabled: true,
    recipients: "",
    subject: saved?.subject ?? "",
    heading: saved?.heading ?? "",
    additionalContent: saved?.additionalContent ?? "",
    format: saved?.format ?? "html",
  };
}

export function renderResetPasswordEmail(customer: WelcomeCustomer, resetUrl: string, settings: NewOrderEmailSettings, shop: RenderContext): RenderedEmail {
  const { context, attachments } = withLogo(shop); // the logo travels inside the email
  const fullName = `${customer.firstName} ${customer.lastName}`.trim() || customer.email;
  const firstName = customer.firstName.trim() || "there";
  const vars = { site_title: context.siteName, customer_name: fullName };

  const subject = oneLine(fill(settings.subject || DEFAULT_RESET_SUBJECT, vars));
  const heading = oneLine(fill(settings.heading || DEFAULT_RESET_HEADING, vars));
  const extra = fill(settings.additionalContent, vars).trim();

  const requested = `Someone has requested a new password for the following account on ${context.siteName}:`;
  const username = "Username: ";
  const ignore = "If you didn't make this request, just ignore this email. If you'd like to proceed:";
  const linkText = "Click here to reset your password";
  const lasts = `This link works for ${RESET_MINUTES === 60 ? "1 hour" : `${RESET_MINUTES} minutes`} and can only be used once.`;
  const thanks = "Thanks for reading.";

  // ---- plain text -----------------------------------------------------------
  const text = [
    heading,
    "",
    `Hi ${firstName},`,
    "",
    requested,
    "",
    `${username}${customer.email}`,
    "",
    ignore,
    "",
    `${linkText}:`,
    resetUrl,
    "",
    lasts,
    "",
    thanks,
    ...(extra ? ["", extra] : []),
  ].join("\n");

  // ---- HTML -----------------------------------------------------------------
  const paragraph = (inner: string, top = 12) => `<p style="margin:${top}px 0 0;font-size:15px;line-height:1.7;color:${INK};">${inner}</p>`;
  const rows = [
    row(
      heroBlock(
        "Password reset",
        heading,
        `<p style="margin:16px 0 0;font-size:16px;line-height:1.6;color:${INK};">Hi ${esc(firstName)},</p>${paragraph(esc(requested), 8)}${paragraph(`${esc(username)}<strong>${esc(customer.email)}</strong>`)}${paragraph(esc(ignore))}`,
      ),
      "36px 40px 0",
    ),
    row(
      `<a href="${esc(resetUrl)}" style="font-size:16px;font-weight:700;line-height:1.6;color:${GOLD_DARK};text-decoration:underline;">${esc(linkText)}</a><div style="margin-top:6px;font-size:13px;line-height:1.6;color:${MUTED};">${esc(lasts)}</div>`,
      "18px 40px 0",
    ),
    row(paragraph(esc(thanks), 0), "22px 40px 0"),
    extra ? `<tr><td class="px" style="padding:18px 40px 0;font-size:15px;line-height:1.7;color:${INK};">${escLines(extra)}</td></tr>` : "",
  ].join("\n      ");

  const html = emailDocument({
    title: subject,
    preheader: `Reset your ${context.siteName} password.`,
    rows,
    footer: `You're receiving this email because a password reset was requested for your account at ${esc(context.siteName)}. If that wasn't you, you can safely ignore it: your password has not changed.`,
    context,
  });

  return { subject, html, text, ...(attachments && { attachments }) };
}

/** Sends the shopper their reset link. Never throws: the route must answer the same whatever happens here. */
export type ResetPasswordNotifier = (customer: WelcomeCustomer, resetUrl: string) => Promise<void>;

/** For tests and apps that don't send mail. */
export const silentResetPasswordNotifier: ResetPasswordNotifier = async () => {};

export function createResetPasswordNotifier({ env, mailer }: { env: Pick<Env, "STOREFRONT_URL" | "NODE_ENV">; mailer: Mailer }): ResetPasswordNotifier {
  return async (customer, resetUrl) => {
    try {
      const settings = await loadResetPasswordEmail();
      const { storeName, contactEmail, contactPhone } = await getSettings();
      const message = renderResetPasswordEmail(customer, resetUrl, settings, {
        siteName: storeName,
        storefrontUrl: env.STOREFRONT_URL?.replace(/\/+$/, ""),
        contactEmail: contactEmail || undefined,
        contactPhone: contactPhone || undefined,
      });
      await mailer.send({
        to: customer.email,
        subject: message.subject,
        text: message.text,
        ...(settings.format === "html" && { html: message.html, ...(message.attachments && { attachments: message.attachments }) }),
      });
      // Failures are logged below; this line is what tells you a reset email really left (silence = it never ran).
      if (env.NODE_ENV !== "test") console.log(`Password-reset email ${mailer.configured ? "sent" : "printed (no SMTP)"} to ${customer.email}.`);
    } catch (error) {
      console.error(`Password-reset email for ${customer.email} failed:`, error instanceof Error ? error.message : error);
    }
  };
}
