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

// The "Order shipped" email: what the shopper gets when the admin moves their order to Shipped (Settings →
// Emails → Order shipped in the admin). It goes to the address they gave at checkout, shows the three-step
// tracker (Order Confirmed, Shipped, Delivered) with the first two ticked, and gives the courier and tracking
// number when the admin entered them. Same look as the other emails (all built from emailParts.ts).

export const DEFAULT_SHIPPED_SUBJECT = "Your {site_title} order #{order_number} has been shipped";
export const DEFAULT_SHIPPED_HEADING = "Your order is on its way";

/** The saved settings for this email. It has no recipients: it always goes to the customer. */
export async function loadShippedOrderEmail(): Promise<NewOrderEmailSettings> {
  const saved = (await Setting.findById("general").lean())?.shippedOrderEmail;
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

export function renderShippedOrderEmail(order: EmailOrder, settings: NewOrderEmailSettings, shop: RenderContext): RenderedEmail {
  const { context, attachments } = withLogo(shop); // the logo travels inside the email
  const customer = nameOf(order.shipping) || order.email;
  const firstName = order.shipping.firstName.trim() || "there";
  const placedOn = orderDate.format(order.createdAt);
  const vars = { site_title: context.siteName, order_number: String(order.number), order_date: placedOn, customer_name: customer };

  const subject = oneLine(fill(settings.subject || DEFAULT_SHIPPED_SUBJECT, vars));
  const heading = oneLine(fill(settings.heading || DEFAULT_SHIPPED_HEADING, vars));
  const extra = fill(settings.additionalContent, vars).trim();
  const accountUrl = context.storefrontUrl ? `${context.storefrontUrl}/my-account/orders` : undefined;
  const contact = [context.contactEmail, context.contactPhone].filter(Boolean).join(" · ");
  const carrier = order.tracking?.carrier?.trim() || "";
  const trackingNumber = order.tracking?.trackingNumber?.trim() || "";

  const intro = `Good news! Your order #${order.number} has been shipped and is on its way to you.`;
  const orderLine = `Order #${order.number} · placed on ${placedOn}`;

  // ---- plain text -----------------------------------------------------------
  const text = [
    heading,
    "",
    `Hi ${firstName},`,
    intro,
    "",
    plainProgress(2),
    ...(trackingNumber ? ["", `Tracking: ${carrier ? `${carrier} · ` : ""}${trackingNumber}`] : []),
    ...(accountUrl ? ["", `View your order: ${accountUrl}`] : []),
    "",
    orderLine,
    "",
    ...plainOrderLines(order),
    "",
    "SHIPPING ADDRESS",
    ...addressLines(order.shipping),
    ...(extra ? ["", extra] : []),
    ...(contact ? ["", `Questions? ${contact}`] : []),
  ].join("\n");

  // ---- HTML -----------------------------------------------------------------
  const trackingBody = `${carrier ? `<strong>${esc(carrier)}</strong><br>` : ""}${carrier ? "Tracking number: " : "Tracking number<br>"}<strong>${esc(trackingNumber)}</strong>`;
  const cards = [...(trackingNumber ? [{ title: "Tracking details", body: trackingBody }] : []), { title: "Shipping to", body: addressBlock(order.shipping) }];

  const rows = [
    row(
      heroBlock(
        "Order shipped",
        heading,
        `<p style="margin:16px 0 0;font-size:16px;line-height:1.6;color:${INK};">Hi ${esc(firstName)},</p><p style="margin:8px 0 0;font-size:15px;line-height:1.7;color:${INK};">${esc(intro)}</p><div style="margin-top:12px;font-size:13px;color:${MUTED};">${esc(orderLine)}</div>`,
      ),
      "36px 40px 0",
    ),
    row(progressBlock(2), "28px 40px 0"),
    row(cardsBlock(cards), "28px 40px 0"),
    accountUrl ? `<tr><td class="px" align="center" style="padding:10px 40px 0;">${buttonBlock("View your order", accountUrl)}</td></tr>` : "",
    row(itemsBlock(order, context), "30px 40px 0"),
    row(totalsBlock(order), "4px 40px 0"),
    extra ? `<tr><td class="px" style="padding:22px 40px 0;font-size:15px;line-height:1.7;color:${INK};">${escLines(extra)}</td></tr>` : "",
    contact ? `<tr><td class="px" align="center" style="padding:26px 40px 0;font-size:14px;line-height:1.6;color:${MUTED};">Questions about your order? Reach us at <strong style="color:${GOLD_DARK};">${esc(contact)}</strong>.</td></tr>` : "",
  ].join("\n      ");

  const html = emailDocument({
    title: subject,
    preheader: `Order #${order.number} has been shipped${trackingNumber ? ` · ${carrier ? `${carrier} ` : ""}${trackingNumber}` : ""}`,
    rows,
    footer: `You're receiving this email because you placed an order at ${esc(context.siteName)}.`,
    context,
  });

  return { subject, html, text, ...(attachments && { attachments }) };
}
