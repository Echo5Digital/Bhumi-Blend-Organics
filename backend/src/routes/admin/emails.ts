import { Router } from "express";
import { z } from "zod";
import type { Env } from "../../config/env.js";
import { HttpError } from "../../lib/httpError.js";
import { parse } from "../../lib/validation.js";
import { Setting, getSettings } from "../../models/Setting.js";
import { DEFAULT_CUSTOMER_HEADING, DEFAULT_CUSTOMER_SUBJECT, loadCustomerOrderEmail, renderCustomerOrderEmail } from "../../services/customerOrderEmail.js";
import { DEFAULT_DELIVERED_HEADING, DEFAULT_DELIVERED_SUBJECT, loadDeliveredOrderEmail, renderDeliveredOrderEmail } from "../../services/deliveredOrderEmail.js";
import { DEFAULT_FAILED_HEADING, DEFAULT_FAILED_SUBJECT, loadFailedOrderEmail, renderFailedOrderEmail } from "../../services/failedOrderEmail.js";
import { DEFAULT_SHIPPED_HEADING, DEFAULT_SHIPPED_SUBJECT, loadShippedOrderEmail, renderShippedOrderEmail } from "../../services/shippedOrderEmail.js";
import type { Mailer } from "../../services/mailer.js";
import { DEFAULT_RESET_HEADING, DEFAULT_RESET_SUBJECT, loadResetPasswordEmail, renderResetPasswordEmail } from "../../services/resetPasswordEmail.js";
import { DEFAULT_HEADING, DEFAULT_SUBJECT, PLACEHOLDERS, loadNewOrderEmail, parseRecipients, renderNewOrderEmail, sampleOrder, type NewOrderEmailSettings, type RenderContext } from "../../services/newOrderEmail.js";
import { DEFAULT_WELCOME_HEADING, DEFAULT_WELCOME_SUBJECT, WELCOME_PLACEHOLDERS, loadWelcomeEmail, previewHtml, renderWelcomeEmail, sampleCustomer } from "../../services/welcomeEmail.js";

// Settings → Emails in the admin. Seven emails, each with the same screen: switch it on or off, its wording,
// a live preview of it built from made-up data, and a button that sends a test copy.
//   new-order       goes to the shop owner (the recipients are set here)
//   order-received  goes to the customer who placed the order
//   failed-order    goes to the customer when the payment for their order fails
//   order-shipped   goes to the customer when the admin marks their order Shipped
//   order-delivered goes to the customer when the admin marks their order Delivered
//   welcome         goes to a customer when they create an account
//   reset-password  goes to a customer who chose "Forgot your password?" (always on: it can't be switched off)

const owner = z.object({
  enabled: z.boolean(),
  recipients: z
    .string()
    .trim()
    .max(500)
    .refine((value) => parseRecipients(value).invalid.length === 0, "Enter valid email addresses, separated by commas."),
  subject: z.string().trim().max(200),
  heading: z.string().trim().max(200),
  additionalContent: z.string().trim().max(1000),
  format: z.enum(["html", "plain"]),
});
const customer = owner.omit({ recipients: true });
// "enabled" is accepted but ignored for the reset email: it is always on.
const alwaysOn = customer.extend({ enabled: z.boolean().optional() });

export function adminEmailRoutes({ env, mailer }: { env: Env; mailer: Mailer }): Router {
  const router = Router();

  // Per email: how the admin screen words it, where its settings are saved, and `build`, which makes the
  // email from made-up data (a sample order, or a sample new customer) for the preview and the test send.
  const kinds = {
    "new-order": {
      title: "New order",
      description: "Sent to the shop owner when a new order is placed.",
      intro: "New order emails are sent to the chosen recipient(s) when a new order is received.",
      recipientLine: "",
      sample: "a sample order",
      placeholders: PLACEHOLDERS as readonly string[],
      field: "newOrderEmail",
      recipientsEditable: true,
      canDisable: true,
      schema: owner,
      defaults: { recipients: env.ORDER_NOTIFY_EMAILS ?? "", subject: DEFAULT_SUBJECT, heading: DEFAULT_HEADING },
      load: () => loadNewOrderEmail(env),
      build: (settings: NewOrderEmailSettings, context: RenderContext) => renderNewOrderEmail(sampleOrder(), settings, context),
    },
    "order-received": {
      title: "Order received",
      description: "Sent to the customer right after they place an order.",
      intro: "This email goes to the customer, at the address they entered at checkout, right after they place an order.",
      recipientLine: "The customer who placed the order (the email address they entered at checkout).",
      sample: "a sample order",
      placeholders: PLACEHOLDERS as readonly string[],
      field: "customerOrderEmail",
      recipientsEditable: false,
      canDisable: true,
      schema: customer,
      defaults: { recipients: "", subject: DEFAULT_CUSTOMER_SUBJECT, heading: DEFAULT_CUSTOMER_HEADING },
      load: () => loadCustomerOrderEmail(),
      build: (settings: NewOrderEmailSettings, context: RenderContext) => renderCustomerOrderEmail(sampleOrder(), settings, context),
    },
    "failed-order": {
      title: "Failed order",
      description: "Sent to the customer when the payment for their order fails.",
      intro: "This email goes to the customer, at the address they entered at checkout, when the payment for their order fails (for example a declined card). It tells them to come back and try a different method of payment.",
      recipientLine: "The customer who placed the order (the email address they entered at checkout).",
      sample: "a sample order",
      placeholders: PLACEHOLDERS as readonly string[],
      field: "failedOrderEmail",
      recipientsEditable: false,
      canDisable: true,
      schema: customer,
      defaults: { recipients: "", subject: DEFAULT_FAILED_SUBJECT, heading: DEFAULT_FAILED_HEADING },
      load: () => loadFailedOrderEmail(),
      build: (settings: NewOrderEmailSettings, context: RenderContext) => renderFailedOrderEmail(sampleOrder(), settings, context),
    },
    "order-shipped": {
      title: "Order shipped",
      description: "Sent to the customer when their order is marked Shipped.",
      intro: "This email goes to the customer, at the address they entered at checkout, when you change their order's status to Shipped. It shows the delivery tracker (Order Confirmed, Shipped, Delivered) with the first two steps ticked, and the address it is going to. It is sent once per order.",
      recipientLine: "The customer who placed the order (the email address they entered at checkout).",
      sample: "a sample order",
      placeholders: PLACEHOLDERS as readonly string[],
      field: "shippedOrderEmail",
      recipientsEditable: false,
      canDisable: true,
      schema: customer,
      defaults: { recipients: "", subject: DEFAULT_SHIPPED_SUBJECT, heading: DEFAULT_SHIPPED_HEADING },
      load: () => loadShippedOrderEmail(),
      build: (settings: NewOrderEmailSettings, context: RenderContext) => renderShippedOrderEmail(sampleOrder(), settings, context),
    },
    "order-delivered": {
      title: "Order delivered",
      description: "Sent to the customer when their order is marked Delivered.",
      intro: "This email goes to the customer, at the address they entered at checkout, when you change their order's status to Delivered. It shows the delivery tracker with every step ticked. It is sent once per order.",
      recipientLine: "The customer who placed the order (the email address they entered at checkout).",
      sample: "a sample order",
      placeholders: PLACEHOLDERS as readonly string[],
      field: "deliveredOrderEmail",
      recipientsEditable: false,
      canDisable: true,
      schema: customer,
      defaults: { recipients: "", subject: DEFAULT_DELIVERED_SUBJECT, heading: DEFAULT_DELIVERED_HEADING },
      load: () => loadDeliveredOrderEmail(),
      build: (settings: NewOrderEmailSettings, context: RenderContext) => renderDeliveredOrderEmail(sampleOrder(), settings, context),
    },
    welcome: {
      title: "New account",
      description: "Sent to a customer right after they create an account.",
      intro: "This email welcomes a new customer, at the address they signed up with, the moment their account is created.",
      recipientLine: "The new customer (the email address they signed up with).",
      sample: "a sample new customer",
      placeholders: WELCOME_PLACEHOLDERS as readonly string[],
      field: "welcomeEmail",
      recipientsEditable: false,
      canDisable: true,
      schema: customer,
      defaults: { recipients: "", subject: DEFAULT_WELCOME_SUBJECT, heading: DEFAULT_WELCOME_HEADING },
      load: () => loadWelcomeEmail(),
      build: (settings: NewOrderEmailSettings, context: RenderContext) => renderWelcomeEmail(sampleCustomer(), settings, context),
    },
    "reset-password": {
      title: "Reset password",
      description: "Sent to a customer who asks to reset their forgotten password.",
      intro: "This email goes to a customer, at the address they typed, when they choose \"Forgot your password?\" on the login form. It carries the link where they choose a new password. It is always on: without it, a customer who forgets their password could not get back in.",
      recipientLine: "The customer who asked to reset their password (the email address they typed).",
      sample: "a sample customer",
      placeholders: WELCOME_PLACEHOLDERS as readonly string[],
      field: "resetPasswordEmail",
      recipientsEditable: false,
      canDisable: false,
      schema: alwaysOn,
      defaults: { recipients: "", subject: DEFAULT_RESET_SUBJECT, heading: DEFAULT_RESET_HEADING },
      load: () => loadResetPasswordEmail(),
      // (the link in the preview and the test email goes nowhere: it carries a made-up token)
      build: (settings: NewOrderEmailSettings, context: RenderContext) =>
        renderResetPasswordEmail(sampleCustomer(), `${context.storefrontUrl ?? "https://example.com"}/my-account/reset-password?token=sample-token-for-the-preview`, settings, context),
    },
  } as const;
  type Kind = keyof typeof kinds;

  const kindOf = (value: string | undefined) => {
    if (!value || !(value in kinds)) throw HttpError.notFound("There is no such email.", "EMAIL_NOT_FOUND");
    return kinds[value as Kind];
  };

  const renderContext = async (): Promise<RenderContext> => {
    const { storeName, contactEmail, contactPhone } = await getSettings();
    return { siteName: storeName, storefrontUrl: env.STOREFRONT_URL?.replace(/\/+$/, ""), contactEmail: contactEmail || undefined, contactPhone: contactPhone || undefined };
  };

  // The Emails tab: one line per email.
  router.get("/", async (_req, res) => {
    const emails = await Promise.all(
      (Object.keys(kinds) as Kind[]).map(async (key) => {
        const kind = kinds[key];
        const settings = await kind.load();
        return { key, title: kind.title, description: kind.description, enabled: settings.enabled, recipients: kind.recipientsEditable ? settings.recipients : "" };
      }),
    );
    res.json({ emails, emailConfigured: mailer.configured });
  });

  router.get("/:kind", async (req, res) => {
    const kind = kindOf(req.params.kind);
    res.json({
      key: req.params.kind,
      title: kind.title,
      description: kind.description,
      recipientsEditable: kind.recipientsEditable,
      // false = always on (no on/off switch on the screen)
      canDisable: kind.canDisable,
      // the wording the screen shows for this email
      intro: kind.intro,
      recipientLine: kind.recipientLine,
      sample: kind.sample,
      settings: await kind.load(),
      // what an empty field falls back to (shown as its placeholder)
      defaults: kind.defaults,
      placeholders: kind.placeholders,
      emailConfigured: mailer.configured,
    });
  });

  router.put("/:kind", async (req, res) => {
    const kind = kindOf(req.params.kind);
    const values = parse(kind.schema, req.body);
    await Setting.findByIdAndUpdate("general", { $set: { [kind.field]: values } }, { upsert: true, runValidators: true });
    res.json({ settings: await kind.load() });
  });

  /** The saved settings with whatever the admin has typed on the page but not saved yet laid over them. */
  const withDraft = async (kind: ReturnType<typeof kindOf>, body: unknown): Promise<NewOrderEmailSettings> => ({ ...(await kind.load()), ...parse(kind.schema.partial(), body) });

  // The email built from made-up data, with the settings as they are on the page right now.
  router.post("/:kind/preview", async (req, res) => {
    const kind = kindOf(req.params.kind);
    const settings = await withDraft(kind, req.body);
    const message = kind.build(settings, await renderContext());
    // (a browser can't open the logo that travels inside the real email, so the preview carries it in the page)
    res.json({ subject: message.subject, text: message.text, html: previewHtml(message), format: settings.format });
  });

  // "Send a test email": the same made-up data, to one address.
  router.post("/:kind/test", async (req, res) => {
    const kind = kindOf(req.params.kind);
    const { to, ...rest } = parse(kind.schema.partial().extend({ to: z.email("Enter a valid email address.").max(254) }), req.body);
    const settings = { ...(await kind.load()), ...rest };
    const message = kind.build(settings, await renderContext());
    await mailer.send({
      to,
      subject: `[TEST] ${message.subject}`,
      text: message.text,
      ...(settings.format === "html" && { html: message.html, ...(message.attachments && { attachments: message.attachments }) }),
    });
    res.json({ sent: true, delivery: mailer.configured ? "email" : "console" });
  });

  return router;
}
