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
  plainProgress,
  progressBlock,
  row,
  totalsBlock,
  INK,
  MUTED,
  GOLD_DARK,
  type EmailOrder,
  type RenderContext,
  type RenderedEmail,
} from "./emailParts.js";
import type { NewOrderEmailSettings } from "./newOrderEmail.js";

// The "Order delivered" email: what the shopper gets when the admin moves their order to Delivered (Settings →
// Emails → Order delivered in the admin). It goes to the address they gave at checkout and shows the three-step
// tracker (Order Confirmed, Shipped, Delivered) with all three ticked. Same look as the other emails (all built
// from emailParts.ts).

export const DEFAULT_DELIVERED_SUBJECT = "Your {site_title} order #{order_number} has been delivered";
export const DEFAULT_DELIVERED_HEADING = "Your order has been delivered";

/** The saved settings for this email. It has no recipients: it always goes to the customer. */
export async function loadDeliveredOrderEmail(): Promise<NewOrderEmailSettings> {
  const saved = (await Setting.findById("general").lean())?.deliveredOrderEmail;
  return {
    enabled: saved?.enabled ?? true,
    recipients: "",
    subject: saved?.subject ?? "",
    heading: saved?.heading ?? "",
    additionalContent: saved?.additionalContent ?? "",
    format: saved?.format ?? "html",
  };
}

// "November 30, 2026", in the shop's time zone, as in the shop's other order emails.
const orderDate = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "Asia/Kolkata" });

export function renderDeliveredOrderEmail(order: EmailOrder, settings: NewOrderEmailSettings, shop: RenderContext): RenderedEmail {
  const { context, attachments } = withLogo(shop); // the logo travels inside the email
  const customer = nameOf(order.shipping) || order.email;
  const firstName = order.shipping.firstName.trim() || "there";
  const placedOn = orderDate.format(order.createdAt);
  const vars = { site_title: context.siteName, order_number: String(order.number), order_date: placedOn, customer_name: customer };

  const subject = oneLine(fill(settings.subject || DEFAULT_DELIVERED_SUBJECT, vars));
  const heading = oneLine(fill(settings.heading || DEFAULT_DELIVERED_HEADING, vars));
  const extra = fill(settings.additionalContent, vars).trim();
  const accountUrl = context.storefrontUrl ? `${context.storefrontUrl}/my-account/orders` : undefined;
  const contact = [context.contactEmail, context.contactPhone].filter(Boolean).join(" · ");

  const intro = `Your order #${order.number} has been delivered. We hope you enjoy it!`;
  const help = "If there is anything wrong with your order, please get in touch with us.";
  const orderLine = `Order #${order.number} · placed on ${placedOn}`;

  // ---- plain text -----------------------------------------------------------
  const text = [
    heading,
    "",
    `Hi ${firstName},`,
    intro,
    help,
    "",
    plainProgress(3),
    ...(accountUrl ? ["", `View your order: ${accountUrl}`] : []),
    "",
    orderLine,
    "",
    ...plainOrderLines(order),
    "",
    "DELIVERED TO",
    ...addressLines(order.shipping),
    ...(extra ? ["", extra] : []),
    ...(contact ? ["", `Questions? ${contact}`] : []),
  ].join("\n");

  // ---- HTML -----------------------------------------------------------------
  const paragraph = (inner: string, top = 12) => `<p style="margin:${top}px 0 0;font-size:15px;line-height:1.7;color:${INK};">${inner}</p>`;

  const rows = [
    row(
      heroBlock(
        "Order delivered",
        heading,
        `<p style="margin:16px 0 0;font-size:16px;line-height:1.6;color:${INK};">Hi ${esc(firstName)},</p>${paragraph(esc(intro), 8)}${paragraph(esc(help), 8)}<div style="margin-top:12px;font-size:13px;color:${MUTED};">${esc(orderLine)}</div>`,
      ),
      "36px 40px 0",
    ),
    row(progressBlock(3), "28px 40px 0"),
    accountUrl ? `<tr><td class="px" align="center" style="padding:28px 40px 0;">${buttonBlock("View your order", accountUrl)}</td></tr>` : "",
    row(itemsBlock(order, context), "30px 40px 0"),
    row(totalsBlock(order), "4px 40px 0"),
    row(cardsBlock([{ title: "Delivered to", body: addressBlock(order.shipping) }]), "30px 40px 0"),
    extra ? `<tr><td class="px" style="padding:22px 40px 0;font-size:15px;line-height:1.7;color:${INK};">${escLines(extra)}</td></tr>` : "",
    contact ? `<tr><td class="px" align="center" style="padding:26px 40px 0;font-size:14px;line-height:1.6;color:${MUTED};">Questions about your order? Reach us at <strong style="color:${GOLD_DARK};">${esc(contact)}</strong>.</td></tr>` : "",
  ].join("\n      ");

  const html = emailDocument({
    title: subject,
    preheader: `Order #${order.number} has been delivered`,
    rows,
    footer: `You're receiving this email because you placed an order at ${esc(context.siteName)}.`,
    context,
  });

  return { subject, html, text, ...(attachments && { attachments }) };
}
