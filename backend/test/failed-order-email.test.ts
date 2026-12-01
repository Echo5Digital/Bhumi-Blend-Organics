import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Order } from "../src/models/Order.js";
import { Setting } from "../src/models/Setting.js";
import { renderFailedOrderEmail } from "../src/services/failedOrderEmail.js";
import { sampleOrder, type NewOrderEmailSettings } from "../src/services/newOrderEmail.js";
import { adminHeader, customerHeader, fakeGateway, fakeMailer, paymentSignature, startTestApp, validAddress, webhookSignature } from "./helpers.js";

// The "Failed order" email the customer gets when their payment fails: how it looks, the admin screen for it,
// and when it is sent (Razorpay's `payment.failed` webhook).

const settings: NewOrderEmailSettings = { enabled: true, recipients: "", subject: "", heading: "", additionalContent: "", format: "html" };
const context = { siteName: "Bhumi Blend Organics" };

describe("the failed-order email itself", () => {
  it("uses the shop's wording: the subject, the heading and the lines under it", () => {
    const { subject, html, text } = renderFailedOrderEmail({ ...sampleOrder(), createdAt: new Date("2026-11-30T10:00:00Z") }, settings, context);
    expect(subject).toBe("Your Bhumi Blend Organics order was unsuccessful");
    // the apostrophes are escaped in the HTML, plain in the text version
    for (const line of [
      "Sorry, your order was unsuccessful",
      "Hi Asha,",
      "Unfortunately, we couldn&#39;t complete your order due to an issue with your payment method.",
      "If you&#39;d like to continue with your purchase, please return to Bhumi Blend Organics and try a different method of payment.",
      "Your order details are as follows:",
      "[Order #20001] (November 30, 2026)",
    ]) {
      expect(html).toContain(line);
    }
    for (const line of [
      "Sorry, your order was unsuccessful",
      "Hi Asha,",
      "Unfortunately, we couldn't complete your order due to an issue with your payment method.",
      "If you'd like to continue with your purchase, please return to Bhumi Blend Organics and try a different method of payment.",
      "Your order details are as follows:",
      "[Order #20001] (November 30, 2026)",
    ]) {
      expect(text).toContain(line);
    }
  });

  it("dates the order in the shop's own time zone (India), not the server's", () => {
    // 20:00 UTC on the 29th is already 1:30 am on the 30th in India
    const message = renderFailedOrderEmail({ ...sampleOrder(), createdAt: new Date("2026-11-29T20:00:00Z") }, settings, context);
    expect(message.html).toContain("[Order #20001] (November 30, 2026)");
  });

  it("does not say the order was received or paid", () => {
    const { html, text } = renderFailedOrderEmail(sampleOrder(), settings, context);
    for (const wrong of ["been received", "received your payment", "Payment pending", "Thank you for your order"]) {
      expect(html).not.toContain(wrong);
      expect(text).not.toContain(wrong);
    }
  });

  it("lists what was ordered, the totals and where it was going", () => {
    const { html, text } = renderFailedOrderEmail(sampleOrder(), settings, { ...context, storefrontUrl: "https://shop.example" });
    for (const expected of ["Organic Saffron Gel", "Aloe Pure Shampoo", "₹1,617.30", "WELCOME10", "Shipping &amp; billing address", "12 Temple Road"]) {
      expect(html).toContain(expected);
    }
    expect(text).toContain("Aloe Pure Shampoo (200ml) x 2: ₹1,198.00");
    expect(html).not.toContain("adminecho5"); // nothing meant for the shop owner
  });

  it("carries the logo inside the email, whatever the shop's address is", () => {
    for (const storefrontUrl of [undefined, "http://localhost:3000", "https://shop.example"]) {
      const message = renderFailedOrderEmail(sampleOrder(), settings, { ...context, storefrontUrl });
      expect(message.html).toContain('src="cid:bb-logo"');
      expect(message.attachments).toEqual([expect.objectContaining({ filename: "bb_logo_.png", cid: "bb-logo", contentType: "image/png" })]);
    }
  });

  it("offers a button back to the customer's orders (where they can pay again) and the shop's contact details, when it knows them", () => {
    const withLinks = renderFailedOrderEmail(sampleOrder(), settings, { ...context, storefrontUrl: "https://shop.example", contactEmail: "hello@shop.example", contactPhone: "98470 00000" });
    expect(withLinks.html).toContain('href="https://shop.example/my-account/orders"');
    expect(withLinks.html).toContain("Try your payment again");
    expect(withLinks.html).toContain("hello@shop.example · 98470 00000");
    expect(withLinks.text).toContain("Try your payment again: https://shop.example/my-account/orders");

    const bare = renderFailedOrderEmail(sampleOrder(), settings, context);
    expect(bare.html).not.toContain("Try your payment again");
    expect(bare.html).not.toContain("Questions about your order");
  });

  it("uses a custom subject, heading and extra text with the placeholders filled", () => {
    const message = renderFailedOrderEmail(
      sampleOrder(),
      { ...settings, subject: "{customer_name}, order #{order_number} didn't go through", heading: "Oops, {customer_name}", additionalContent: "Need help? Write to {site_title}." },
      context,
    );
    expect(message.subject).toBe("Asha Nair, order #20001 didn't go through");
    expect(message.html).toContain("Oops, Asha Nair");
    expect(message.html).toContain("Need help? Write to Bhumi Blend Organics.");
  });

  it("never lets a customer's words become HTML, or a header", () => {
    const order = sampleOrder();
    const evil = `<script>alert(1)</script>"><img src=x onerror=alert(2)>`;
    const message = renderFailedOrderEmail({ ...order, shipping: { ...order.shipping, firstName: evil }, items: [{ ...order.items[0]!, name: evil }] }, { ...settings, subject: "Order for {customer_name}" }, context);
    expect(message.html).not.toContain("<script>");
    expect(message.html).not.toContain("<img src=x");
    expect(message.html).toContain("&lt;script&gt;");

    const injected = renderFailedOrderEmail({ ...order, shipping: { ...order.shipping, firstName: "Asha\r\nBcc: evil@example.com" } }, { ...settings, subject: "Order for {customer_name}" }, context);
    expect(injected.subject).not.toMatch(/[\r\n]/);
  });
});

// ---- the admin screen -----------------------------------------------------------

describe("Settings → Emails (admin): Failed order", () => {
  const mail = fakeMailer();
  let ctx: Awaited<ReturnType<typeof startTestApp>>;
  let auth: { Authorization: string };
  beforeAll(async () => {
    ctx = await startTestApp({ mailer: mail.mailer });
    auth = await adminHeader(ctx.api);
  });
  afterAll(() => ctx.stop());
  beforeEach(async () => {
    await Setting.deleteMany({});
    mail.outbox.length = 0;
  });

  it("is in the list of emails, on, next to the other order emails", async () => {
    const { body } = await ctx.api.get("/api/admin/emails").set(auth).expect(200);
    expect(body.emails.map((email: { key: string }) => email.key)).toEqual(["new-order", "order-received", "failed-order", "order-shipped", "order-delivered", "welcome", "reset-password"]);
    expect(body.emails.find((email: { key: string }) => email.key === "failed-order")).toEqual({ key: "failed-order", title: "Failed order", description: expect.any(String), enabled: true, recipients: "" });
  });

  it("starts on, with no recipient field and the default wording as placeholders", async () => {
    const { body } = await ctx.api.get("/api/admin/emails/failed-order").set(auth).expect(200);
    expect(body).toMatchObject({ key: "failed-order", title: "Failed order", recipientsEditable: false, sample: "a sample order" });
    expect(body.settings).toEqual({ enabled: true, recipients: "", subject: "", heading: "", additionalContent: "", format: "html" });
    expect(body.defaults).toEqual({ recipients: "", subject: "Your {site_title} order was unsuccessful", heading: "Sorry, your order was unsuccessful" });
    expect(body.placeholders).toEqual(["{site_title}", "{order_number}", "{order_date}", "{customer_name}"]);
  });

  it("saves its own settings without touching the other emails", async () => {
    await ctx.api.put("/api/admin/emails/order-received").set(auth).send({ enabled: true, subject: "", heading: "Received heading", additionalContent: "", format: "html" }).expect(200);
    const saved = await ctx.api.put("/api/admin/emails/failed-order").set(auth).send({ enabled: false, subject: "Payment failed", heading: "Failed heading", additionalContent: "Bye", format: "plain" }).expect(200);
    expect(saved.body.settings).toEqual({ enabled: false, recipients: "", subject: "Payment failed", heading: "Failed heading", additionalContent: "Bye", format: "plain" });

    expect((await ctx.api.get("/api/admin/emails/failed-order").set(auth)).body.settings).toMatchObject({ enabled: false, heading: "Failed heading" });
    expect((await ctx.api.get("/api/admin/emails/order-received").set(auth)).body.settings).toMatchObject({ enabled: true, heading: "Received heading" });
  });

  it("refuses a bad format and needs an admin", async () => {
    const ok = { enabled: true, subject: "", heading: "", additionalContent: "", format: "html" };
    expect((await ctx.api.put("/api/admin/emails/failed-order").set(auth).send({ ...ok, format: "pdf" })).status).toBe(400);
    expect((await ctx.api.put("/api/admin/emails/failed-order").send(ok)).status).toBe(401);
    expect((await ctx.api.put("/api/admin/emails/failed-order").set(await customerHeader(ctx)).send(ok)).status).toBe(401);
  });

  it("previews the email with what is typed, without saving it", async () => {
    const preview = await ctx.api.post("/api/admin/emails/failed-order/preview").set(auth).send({ heading: "Fresh heading", additionalContent: "A little extra" }).expect(200);
    expect(preview.body.subject).toBe("Your Bhumi Blend Organics order was unsuccessful");
    expect(preview.body.html).toContain("Fresh heading");
    expect(preview.body.html).toContain("Hi Asha,");
    expect(preview.body.html).toContain("Your order details are as follows:");
    expect(preview.body.html).toContain("A little extra");
    expect(preview.body.html).toContain('src="data:image/png;base64,'); // the logo, in the page for the browser
    expect(preview.body.html).not.toContain("cid:");
    expect((await ctx.api.get("/api/admin/emails/failed-order").set(auth)).body.settings.heading).toBe("");
  });

  it("sends a test copy to one address, marked as a test", async () => {
    await ctx.api.post("/api/admin/emails/failed-order/test").set(auth).send({ to: "me@example.com", heading: "Test heading" }).expect(200);
    expect(mail.outbox).toHaveLength(1);
    expect(mail.outbox[0]).toMatchObject({ to: "me@example.com", subject: "[TEST] Your Bhumi Blend Organics order was unsuccessful" });
    expect(mail.outbox[0]!.html).toContain("Test heading");
    expect(mail.outbox[0]!.attachments).toEqual([expect.objectContaining({ cid: "bb-logo" })]);
  });
});

// ---- when it is sent --------------------------------------------------------------

const cart = { items: [{ slug: "aloe-pure-shampoo", qty: 1 }], email: "buyer@example.com", shipping: validAddress };

describe("when Razorpay reports that a payment failed", () => {
  const mail = fakeMailer();
  const gateway = fakeGateway();
  let ctx: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => {
    ctx = await startTestApp({ payments: gateway.gateway, mailer: mail.mailer });
  });
  afterAll(() => ctx.stop());
  beforeEach(async () => {
    await Order.deleteMany({});
    await Setting.deleteMany({});
    mail.outbox.length = 0;
  });

  async function place() {
    const placed = (await ctx.api.post("/api/orders").set(await customerHeader(ctx)).send(cart).expect(201)).body;
    return { number: placed.order.number as number, token: placed.accessToken as string, rzp: placed.payment.razorpayOrderId as string };
  }
  type Placed = Awaited<ReturnType<typeof place>>;

  const send = (event: string, order: { rzp: string }, extra: Record<string, unknown> = {}) => {
    const raw = JSON.stringify({ event, payload: { payment: { entity: { id: "pay_f1", order_id: order.rzp, amount: 59900, ...extra } } } });
    return ctx.api.post("/api/webhooks/razorpay").set("Content-Type", "application/json").set("X-Razorpay-Signature", webhookSignature(raw)).send(raw);
  };
  const fail = (order: Placed) => send("payment.failed", order, { error_description: "Your card was declined" });
  const stored = (number: number) => Order.findOne({ number });
  const notes = async (number: number) => ((await stored(number))?.notes ?? []).map((note) => note.text);

  it("emails the customer, at the address they gave, and writes it on the order", async () => {
    const order = await place();
    expect(mail.outbox).toHaveLength(0); // nothing for merely placing it
    await fail(order).expect(200);

    expect(mail.outbox).toHaveLength(1);
    expect(mail.outbox[0]).toMatchObject({ to: "buyer@example.com", subject: "Your Bhumi Blend Organics order was unsuccessful" });
    expect(mail.outbox[0]!.html).toContain("Sorry, your order was unsuccessful");
    expect(mail.outbox[0]!.html).toContain(`[Order #${order.number}]`);
    expect(mail.outbox[0]!.html).toContain("Aloe Pure Shampoo");
    expect(mail.outbox[0]!.attachments).toEqual([expect.objectContaining({ cid: "bb-logo" })]);
    expect(await notes(order.number)).toContain("Failed-order email sent to buyer@example.com.");
    // the failure itself is still recorded, so the admin sees the order as Failed
    expect((await stored(order.number))?.payment?.lastError).toBe("Your card was declined");
  });

  it("does not put Razorpay's reason (or anything technical) in the customer's email", async () => {
    const order = await place();
    await fail(order).expect(200);
    expect(mail.outbox[0]!.html).not.toContain("card was declined");
    expect(mail.outbox[0]!.text).not.toContain("card was declined");
    expect(mail.outbox[0]!.html).not.toContain("pay_f1");
    expect(mail.outbox[0]!.html).not.toContain(order.rzp);
  });

  it("sends it once, however many failed tries Razorpay reports", async () => {
    const order = await place();
    await fail(order).expect(200);
    await fail(order).expect(200);
    await Promise.all([fail(order), fail(order)]);
    expect(mail.outbox).toHaveLength(1);
    expect((await notes(order.number)).filter((text) => text.startsWith("Failed-order email sent"))).toHaveLength(1);
  });

  it("sends nothing when the email is switched off in the admin, but still records the failure", async () => {
    await Setting.updateOne({ _id: "general" }, { $set: { failedOrderEmail: { enabled: false } } }, { upsert: true });
    const order = await place();
    await fail(order).expect(200);
    expect(mail.outbox).toHaveLength(0);
    expect((await stored(order.number))?.payment?.lastError).toBe("Your card was declined");
  });

  it("uses the subject, heading and format saved in the admin", async () => {
    await Setting.updateOne({ _id: "general" }, { $set: { failedOrderEmail: { subject: "Order #{order_number} didn't go through", heading: "Payment failed", format: "plain" } } }, { upsert: true });
    const order = await place();
    await fail(order).expect(200);
    expect(mail.outbox[0]!.subject).toBe(`Order #${order.number} didn't go through`);
    expect(mail.outbox[0]!.html).toBeUndefined(); // plain text only
    expect(mail.outbox[0]!.text).toContain("Payment failed");
    expect(mail.outbox[0]!.text).toContain("Hi Asha,");
  });

  it("says nothing for an order that is already paid (a late failed try after a good one)", async () => {
    const order = await place();
    await ctx.api
      .post(`/api/orders/${order.number}/verify-payment`)
      .set("X-Order-Token", order.token)
      .send({ razorpay_order_id: order.rzp, razorpay_payment_id: "pay_ok", razorpay_signature: paymentSignature(order.rzp, "pay_ok") })
      .expect(200);
    mail.outbox.length = 0; // (the "New order" and "Order received" emails)

    await fail(order).expect(200);
    expect(mail.outbox).toHaveLength(0);
    const after = await stored(order.number);
    expect(after?.paymentStatus).toBe("paid");
    expect(after?.payment?.lastError).toBeUndefined();
  });

  it("says nothing for an order that was cancelled", async () => {
    const order = await place();
    await ctx.api.post(`/api/orders/${order.number}/cancel`).set("X-Order-Token", order.token).expect(200);
    await fail(order).expect(200);
    expect(mail.outbox).toHaveLength(0);
    expect(await notes(order.number)).not.toContain("Failed-order email sent to buyer@example.com.");
  });

  it("is not sent for other events, an unknown order or a webhook with a bad signature", async () => {
    const order = await place();
    await send("payment.authorized", order).expect(200);
    await send("order.paid", { rzp: "order_unknown" }).expect(200);
    await send("payment.failed", { rzp: "order_unknown" }).expect(200);
    await ctx.api.post("/api/webhooks/razorpay").set("Content-Type", "application/json").set("X-Razorpay-Signature", "bad").send(JSON.stringify({ event: "payment.failed", payload: { payment: { entity: { id: "x", order_id: order.rzp } } } })).expect(400);
    expect(mail.outbox).toHaveLength(0);
    expect((await stored(order.number))?.payment?.lastError).toBeUndefined();
  });

  it("when the email can't be sent, still answers Razorpay, notes it on the order and sends it on the next failed try", async () => {
    const order = await place();
    mail.failNext();
    await fail(order).expect(200); // Razorpay must get its 200, or it keeps calling again
    expect(mail.outbox).toHaveLength(0);
    expect(await notes(order.number)).toContain("The failed-order email could not be sent to buyer@example.com.");
    expect((await stored(order.number))?.failedEmailSentAt).toBeUndefined();
    expect((await stored(order.number))?.payment?.lastError).toBe("Your card was declined");

    await fail(order).expect(200);
    expect(mail.outbox).toHaveLength(1);
    expect(mail.outbox[0]!.to).toBe("buyer@example.com");
  });

  it("does not touch the other emails: a paid order still sends exactly the usual two", async () => {
    const order = await place();
    await fail(order).expect(200); // the failed try first
    mail.outbox.length = 0;
    await send("payment.captured", order, { amount: Math.round((await stored(order.number))!.total * 100) }).expect(200);
    // the shopper gets "Order received" (there is no owner recipient here), and no second "unsuccessful" email
    expect(mail.outbox.map((message) => message.subject)).toEqual(["Your Bhumi Blend Organics order has been received!"]);
    expect((await stored(order.number))?.paymentStatus).toBe("paid");
    expect((await stored(order.number))?.payment?.lastError).toBeUndefined();
  });
});
