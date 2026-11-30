import { Setting } from "../models/Setting.js";
import { withLogo } from "./emailLogo.js";
import {
  addressBlock,
  addressLines,
  buttonBlock,
  cardsBlock,
  emailDocument,
  esc,
  escLines,
  fill,
  heroBlock,
  itemsBlock,
  nameOf,
  oneLine,
  plainOrderLines,
  row,
  totalsBlock,
  INK,
  MUTED,
  GOLD_DARK,
  SERIF,
  type EmailOrder,
  type RenderContext,
  type RenderedEmail,
} from "./emailParts.js";
import type { NewOrderEmailSettings } from "./newOrderEmail.js";

// The "Failed order" email: what the shopper gets when the payment for their order doesn't go through
// (Settings → Emails → Failed order in the admin). It goes to the address they gave at checkout and tells
// them to come back and try another way to pay. Same look as the other emails (all built from
// emailParts.ts); the wording of the first lines follows the shop's WooCommerce email.

export const DEFAULT_FAILED_SUBJECT = "Your {site_title} order was unsuccessful";
export const DEFAULT_FAILED_HEADING = "Sorry, your order was unsuccessful";

/** The saved settings for this email. It has no recipients: it always goes to the customer. */
export async function loadFailedOrderEmail(): Promise<NewOrderEmailSettings> {
  const saved = (await Setting.findById("general").lean())?.failedOrderEmail;
  return {
    enabled: saved?.enabled ?? true,
    recipients: "",
    subject: saved?.subject ?? "",
    heading: saved?.heading ?? "",
    additionalContent: saved?.additionalContent ?? "",
    format: saved?.format ?? "html",
  };
}

// "November 30, 2026", in the shop's time zone, as in the shop's WooCommerce email.
const orderDate = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "Asia/Kolkata" });

export function renderFailedOrderEmail(order: EmailOrder, settings: NewOrderEmailSettings, shop: RenderContext): RenderedEmail {
  const { context, attachments } = withLogo(shop); // the logo travels inside the email
  const customer = nameOf(order.shipping) || order.email;
  const firstName = order.shipping.firstName.trim() || "there";
  const placedOn = orderDate.format(order.createdAt);
  const vars = { site_title: context.siteName, order_number: String(order.number), order_date: placedOn, customer_name: customer };

  const subject = oneLine(fill(settings.subject || DEFAULT_FAILED_SUBJECT, vars));
  const heading = oneLine(fill(settings.heading || DEFAULT_FAILED_HEADING, vars));
  const extra = fill(settings.additionalContent, vars).trim();
  const accountUrl = context.storefrontUrl ? `${context.storefrontUrl}/my-account/orders` : undefined;
  const contact = [context.contactEmail, context.contactPhone].filter(Boolean).join(" · ");

  const sorry = "Unfortunately, we couldn't complete your order due to an issue with your payment method.";
  const tryAgain = `If you'd like to continue with your purchase, please return to ${context.siteName} and try a different method of payment.`;
  const details = "Your order details are as follows:";
  const orderLine = `[Order #${order.number}] (${placedOn})`;

  // ---- plain text -----------------------------------------------------------
  const text = [
    heading,
    "",
    `Hi ${firstName},`,
    "",
    sorry,
    "",
    tryAgain,
    ...(accountUrl ? ["", `Try your payment again: ${accountUrl}`] : []),
    "",
    details,
    "",
    orderLine,
    "",
    ...plainOrderLines(order),
    "",
    order.billingSameAsShipping ? "SHIPPING & BILLING ADDRESS" : "SHIPPING ADDRESS",
    ...addressLines(order.shipping),
    ...(order.billingSameAsShipping ? [] : ["", "BILLING ADDRESS", ...addressLines(order.billing)]),
    ...(extra ? ["", extra] : []),
    ...(contact ? ["", `Questions? ${contact}`] : []),
  ].join("\n");

  // ---- HTML -----------------------------------------------------------------
  const paragraph = (inner: string, top = 12) => `<p style="margin:${top}px 0 0;font-size:15px;line-height:1.7;color:${INK};">${inner}</p>`;
  const cards = [
    { title: order.billingSameAsShipping ? "Shipping & billing address" : "Shipping address", body: addressBlock(order.shipping) },
    ...(order.billingSameAsShipping ? [] : [{ title: "Billing address", body: addressBlock(order.billing) }]),
  ];

  const rows = [
    row(
      heroBlock(
        "Order unsuccessful",
        heading,
        `<p style="margin:16px 0 0;font-size:16px;line-height:1.6;color:${INK};">Hi ${esc(firstName)},</p>${paragraph(esc(sorry), 8)}${paragraph(esc(tryAgain))}`,
      ),
      "36px 40px 0",
    ),
    accountUrl ? `<tr><td class="px" align="center" style="padding:26px 40px 0;">${buttonBlock("Try your payment again", accountUrl)}</td></tr>` : "",
    row(`${paragraph(esc(details), 0)}<h2 style="margin:14px 0 0;font-family:${SERIF};font-size:20px;line-height:1.3;font-weight:700;color:${GOLD_DARK};">${esc(orderLine)}</h2>`, "30px 40px 0"),
    row(itemsBlock(order, context), "16px 40px 0"),
    row(totalsBlock(order), "4px 40px 0"),
    row(cardsBlock(cards), "30px 40px 0"),
    extra ? `<tr><td class="px" style="padding:22px 40px 0;font-size:15px;line-height:1.7;color:${INK};">${escLines(extra)}</td></tr>` : "",
    contact ? `<tr><td class="px" align="center" style="padding:26px 40px 0;font-size:14px;line-height:1.6;color:${MUTED};">Questions about your order? Reach us at <strong style="color:${GOLD_DARK};">${esc(contact)}</strong>.</td></tr>` : "",
  ].join("\n      ");

  const html = emailDocument({
    title: subject,
    preheader: `We couldn't complete your order #${order.number}. Please try a different method of payment.`,
    rows,
    footer: `You're receiving this email because the payment for your order at ${esc(context.siteName)} didn't go through.`,
    context,
  });

  return { subject, html, text, ...(attachments && { attachments }) };
}
