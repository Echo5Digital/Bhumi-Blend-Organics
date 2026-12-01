import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Order } from "../src/models/Order.js";
import { Setting } from "../src/models/Setting.js";
import { renderDeliveredOrderEmail } from "../src/services/deliveredOrderEmail.js";
import { sampleOrder, type NewOrderEmailSettings } from "../src/services/newOrderEmail.js";
import { renderShippedOrderEmail } from "../src/services/shippedOrderEmail.js";
import { adminHeader, customerHeader, fakeGateway, fakeMailer, paymentSignature, startTestApp, validAddress } from "./helpers.js";

// The "Order shipped" and "Order delivered" emails the customer gets when the admin moves their order to those
// statuses: how they look, their admin screens, and when they are sent.

const settings: NewOrderEmailSettings = { enabled: true, recipients: "", subject: "", heading: "", additionalContent: "", format: "html" };
const context = { siteName: "Bhumi Blend Organics" };
const tracking = { carrier: "India Post", trackingNumber: "EE123456789IN" };
const ticks = (html: string) => (html.match(/&#10003;/g) ?? []).length;

describe("the Order shipped email itself", () => {
  it("has the shop's wording, and ticks the first two steps of the tracker", () => {
    const { subject, html, text } = renderShippedOrderEmail({ ...sampleOrder(), createdAt: new Date("2026-11-30T10:00:00Z"), tracking }, settings, context);
    expect(subject).toBe("Your Bhumi Blend Organics order #20001 has been shipped");
    for (const line of ["Your order is on its way", "Hi Asha,", "Good news! Your order #20001 has been shipped and is on its way to you.", "Order #20001 · placed on November 30, 2026"]) {
      expect(html).toContain(line);
      expect(text).toContain(line);
    }
    for (const step of ["Order Confirmed", "Shipped", "Delivered"]) expect(html).toContain(step);
    expect(ticks(html)).toBe(2);
    expect(text).toContain("Progress: Order Confirmed [x]  Shipped [x]  Delivered [ ]");
  });

  it("shows the courier and the tracking number when the admin entered them", () => {
    const { html, text } = renderShippedOrderEmail({ ...sampleOrder(), tracking }, settings, context);
    expect(html).toContain("Tracking details");
    expect(html).toContain("<strong>India Post</strong>");
    expect(html).toContain("EE123456789IN");
    expect(text).toContain("Tracking: India Post · EE123456789IN");

    const numberOnly = renderShippedOrderEmail({ ...sampleOrder(), tracking: { trackingNumber: "AB1234" } }, settings, context);
    expect(numberOnly.html).toContain("AB1234");
    expect(numberOnly.text).toContain("Tracking: AB1234");
  });

  it("is still a good email with no tracking number: no empty tracking box", () => {
    for (const noTracking of [undefined, null, { carrier: "India Post" }, { carrier: "", trackingNumber: "" }]) {
      const { html, text } = renderShippedOrderEmail({ ...sampleOrder(), tracking: noTracking }, settings, context);
      expect(html).not.toContain("Tracking details");
      expect(text).not.toContain("Tracking:");
      expect(html).toContain("Shipping to");
      expect(html).toContain("12 Temple Road");
    }
  });

  it("lists what was ordered and the totals, and offers a button to the customer's orders", () => {
    const { html, text } = renderShippedOrderEmail(sampleOrder(), settings, { ...context, storefrontUrl: "https://shop.example", contactEmail: "hello@shop.example" });
    for (const expected of ["Organic Saffron Gel", "Aloe Pure Shampoo", "₹1,617.30"]) expect(html).toContain(expected);
    expect(html).toContain('href="https://shop.example/my-account/orders"');
    expect(html).toContain("View your order");
    expect(text).toContain("View your order: https://shop.example/my-account/orders");
    expect(html).toContain("hello@shop.example");
    const bare = renderShippedOrderEmail(sampleOrder(), settings, context);
    expect(bare.html).not.toContain("View your order");
  });

  it("carries the logo inside the email, and nothing meant for the shop owner", () => {
    const message = renderShippedOrderEmail(sampleOrder(), settings, { ...context, storefrontUrl: "http://localhost:3000" });
    expect(message.html).toContain('src="cid:bb-logo"');
    expect(message.attachments).toEqual([expect.objectContaining({ cid: "bb-logo" })]);
    expect(message.html).not.toContain("adminecho5");
  });

  it("uses a custom subject, heading and extra text with the placeholders filled", () => {
    const message = renderShippedOrderEmail(sampleOrder(), { ...settings, subject: "{customer_name}, #{order_number} is moving", heading: "On its way, {customer_name}", additionalContent: "From all of us at {site_title}." }, context);
    expect(message.subject).toBe("Asha Nair, #20001 is moving");
    expect(message.html).toContain("On its way, Asha Nair");
    expect(message.html).toContain("From all of us at Bhumi Blend Organics.");
  });

  it("never lets a customer's or the admin's words become HTML, or a header", () => {
    const evil = `<script>alert(1)</script>"><img src=x onerror=alert(2)>`;
    const order = sampleOrder();
    const message = renderShippedOrderEmail(
      { ...order, shipping: { ...order.shipping, firstName: evil }, tracking: { carrier: evil, trackingNumber: evil } },
      { ...settings, subject: "Order for {customer_name}" },
      context,
    );
    expect(message.html).not.toContain("<script>");
    expect(message.html).not.toContain("<img src=x");
    expect(message.html).toContain("&lt;script&gt;");
    const injected = renderShippedOrderEmail({ ...order, shipping: { ...order.shipping, firstName: "Asha\r\nBcc: evil@example.com" } }, { ...settings, subject: "Order for {customer_name}" }, context);
    expect(injected.subject).not.toMatch(/[\r\n]/);
  });
});

describe("the Order delivered email itself", () => {
  it("has the shop's wording, and ticks all three steps of the tracker", () => {
    const { subject, html, text } = renderDeliveredOrderEmail({ ...sampleOrder(), createdAt: new Date("2026-11-30T10:00:00Z") }, settings, context);
    expect(subject).toBe("Your Bhumi Blend Organics order #20001 has been delivered");
    for (const line of ["Your order has been delivered", "Hi Asha,", "Your order #20001 has been delivered. We hope you enjoy it!", "Order #20001 · placed on November 30, 2026"]) {
      expect(html).toContain(line);
      expect(text).toContain(line);
    }
    expect(ticks(html)).toBe(3);
    expect(text).toContain("Progress: Order Confirmed [x]  Shipped [x]  Delivered [x]");
  });

  it("lists what was delivered, where it went and the totals, with a button to the customer's orders", () => {
    const { html, text } = renderDeliveredOrderEmail(sampleOrder(), settings, { ...context, storefrontUrl: "https://shop.example", contactPhone: "98470 00000" });
    for (const expected of ["Organic Saffron Gel", "₹1,617.30", "Delivered to", "12 Temple Road", "98470 00000"]) expect(html).toContain(expected);
    expect(html).toContain('href="https://shop.example/my-account/orders"');
    expect(text).toContain("DELIVERED TO");
  });

  it("does not talk about tracking numbers or shipping it", () => {
    const { html, text } = renderDeliveredOrderEmail({ ...sampleOrder(), tracking }, settings, context);
    for (const wrong of ["Tracking details", "EE123456789IN", "on its way"]) {
      expect(html).not.toContain(wrong);
      expect(text).not.toContain(wrong);
    }
  });

  it("never lets a customer's words become HTML, or a header", () => {
    const order = sampleOrder();
    const message = renderDeliveredOrderEmail({ ...order, shipping: { ...order.shipping, firstName: `<script>alert(1)</script>` } }, { ...settings, subject: "For {customer_name}" }, context);
    expect(message.html).not.toContain("<script>");
    const injected = renderDeliveredOrderEmail({ ...order, shipping: { ...order.shipping, firstName: "Asha\r\nBcc: evil@example.com" } }, { ...settings, subject: "For {customer_name}" }, context);
    expect(injected.subject).not.toMatch(/[\r\n]/);
  });
});

// ---- the admin screens ------------------------------------------------------------------

describe("Settings → Emails (admin): Order shipped and Order delivered", () => {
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

  it("are in the list of emails, on, after the failed-order email", async () => {
    const { body } = await ctx.api.get("/api/admin/emails").set(auth).expect(200);
    expect(body.emails.map((email: { key: string }) => email.key)).toEqual(["new-order", "order-received", "failed-order", "order-shipped", "order-delivered", "welcome", "reset-password"]);
    for (const [key, title] of [["order-shipped", "Order shipped"], ["order-delivered", "Order delivered"]]) {
      expect(body.emails.find((email: { key: string }) => email.key === key)).toEqual({ key, title, description: expect.any(String), enabled: true, recipients: "" });
    }
  });

  it("start on, with no recipient field and the default wording as placeholders", async () => {
    const shipped = (await ctx.api.get("/api/admin/emails/order-shipped").set(auth).expect(200)).body;
    expect(shipped).toMatchObject({ key: "order-shipped", recipientsEditable: false, canDisable: true, sample: "a sample order" });
    expect(shipped.settings).toEqual({ enabled: true, recipients: "", subject: "", heading: "", additionalContent: "", format: "html" });
    expect(shipped.defaults).toEqual({ recipients: "", subject: "Your {site_title} order #{order_number} has been shipped", heading: "Your order is on its way" });

    const delivered = (await ctx.api.get("/api/admin/emails/order-delivered").set(auth).expect(200)).body;
    expect(delivered.defaults).toEqual({ recipients: "", subject: "Your {site_title} order #{order_number} has been delivered", heading: "Your order has been delivered" });
    expect(delivered.placeholders).toEqual(["{site_title}", "{order_number}", "{order_date}", "{customer_name}"]);
  });

  it("save their own settings without touching each other or the other emails", async () => {
    await ctx.api.put("/api/admin/emails/failed-order").set(auth).send({ enabled: true, subject: "", heading: "Failed heading", additionalContent: "", format: "html" }).expect(200);
    await ctx.api.put("/api/admin/emails/order-shipped").set(auth).send({ enabled: false, subject: "On the way", heading: "Shipped heading", additionalContent: "Bye", format: "plain" }).expect(200);
    await ctx.api.put("/api/admin/emails/order-delivered").set(auth).send({ enabled: true, subject: "", heading: "Delivered heading", additionalContent: "", format: "html" }).expect(200);

    expect((await ctx.api.get("/api/admin/emails/order-shipped").set(auth)).body.settings).toEqual({ enabled: false, recipients: "", subject: "On the way", heading: "Shipped heading", additionalContent: "Bye", format: "plain" });
    expect((await ctx.api.get("/api/admin/emails/order-delivered").set(auth)).body.settings).toMatchObject({ enabled: true, heading: "Delivered heading" });
    expect((await ctx.api.get("/api/admin/emails/failed-order").set(auth)).body.settings).toMatchObject({ heading: "Failed heading" });
  });

  it("refuse a bad format, and need an admin", async () => {
    const ok = { enabled: true, subject: "", heading: "", additionalContent: "", format: "html" };
    for (const key of ["order-shipped", "order-delivered"]) {
      expect((await ctx.api.put(`/api/admin/emails/${key}`).set(auth).send({ ...ok, format: "pdf" })).status).toBe(400);
      expect((await ctx.api.put(`/api/admin/emails/${key}`).send(ok)).status).toBe(401);
      expect((await ctx.api.put(`/api/admin/emails/${key}`).set(await customerHeader(ctx)).send(ok)).status).toBe(401);
    }
  });

  it("preview with what is typed, without saving it", async () => {
    const shipped = await ctx.api.post("/api/admin/emails/order-shipped/preview").set(auth).send({ heading: "Fresh heading" }).expect(200);
    expect(shipped.body.subject).toBe("Your Bhumi Blend Organics order #20001 has been shipped");
    expect(shipped.body.html).toContain("Fresh heading");
    expect(shipped.body.html).toContain("Shipping to"); // what customers get: no tracking box, as the admin has no tracking field
    expect(shipped.body.html).not.toContain("Tracking details");
    expect(shipped.body.html).toContain('src="data:image/png;base64,');
    expect((await ctx.api.get("/api/admin/emails/order-shipped").set(auth)).body.settings.heading).toBe("");

    const delivered = await ctx.api.post("/api/admin/emails/order-delivered/preview").set(auth).send({}).expect(200);
    expect(delivered.body.html).toContain("Your order has been delivered");
  });

  it("send a test copy to one address, marked as a test", async () => {
    await ctx.api.post("/api/admin/emails/order-shipped/test").set(auth).send({ to: "me@example.com" }).expect(200);
    await ctx.api.post("/api/admin/emails/order-delivered/test").set(auth).send({ to: "me@example.com" }).expect(200);
    expect(mail.outbox.map((message) => message.subject)).toEqual([
      "[TEST] Your Bhumi Blend Organics order #20001 has been shipped",
      "[TEST] Your Bhumi Blend Organics order #20001 has been delivered",
    ]);
  });
});

// ---- when they are sent -------------------------------------------------------------------

describe("when the admin changes an order's status", () => {
  const mail = fakeMailer();
  const gateway = fakeGateway();
  let ctx: Awaited<ReturnType<typeof startTestApp>>;
  let auth: { Authorization: string };
  beforeAll(async () => {
    ctx = await startTestApp({ payments: gateway.gateway, mailer: mail.mailer });
    auth = await adminHeader(ctx.api);
  });
  afterAll(() => ctx.stop());
  beforeEach(async () => {
    await Order.deleteMany({});
    await Setting.deleteMany({});
    mail.outbox.length = 0;
  });

  type Placed = { number: number; token: string; razorpayOrderId: string };
  async function place(email = "buyer@example.com"): Promise<Placed> {
    const response = await ctx.api.post("/api/orders").set(await customerHeader(ctx)).send({ items: [{ slug: "aloe-pure-shampoo", qty: 1 }], email, shipping: validAddress }).expect(201);
    return { number: response.body.order.number, token: response.body.accessToken, razorpayOrderId: response.body.payment.razorpayOrderId };
  }
  async function pay(order: Placed) {
    await ctx.api
      .post(`/api/orders/${order.number}/verify-payment`)
      .set("X-Order-Token", order.token)
      .send({ razorpay_order_id: order.razorpayOrderId, razorpay_payment_id: `pay_${order.number}`, razorpay_signature: paymentSignature(order.razorpayOrderId, `pay_${order.number}`) })
      .expect(200);
  }
  /** A paid order, with the emails its payment sent already cleared out of the outbox. */
  async function paidOrder(email?: string) {
    const order = await place(email);
    await pay(order);
    mail.outbox.length = 0;
    return order;
  }
  const patch = (number: number, body: object) => ctx.api.patch(`/api/admin/orders/${number}`).set(auth).send(body);
  const stored = (number: number) => Order.findOne({ number });
  const notes = async (number: number) => ((await stored(number))?.notes ?? []).map((note) => note.text);

  it("emails the customer, at the address they gave, when it becomes Shipped, with the tracking sent in the same change", async () => {
    const order = await paidOrder("shopper@example.com");
    const response = await patch(order.number, { status: "shipped", tracking: { carrier: "India Post", trackingNumber: "EE123456789IN" } }).expect(200);

    expect(mail.outbox).toHaveLength(1);
    expect(mail.outbox[0]).toMatchObject({ to: "shopper@example.com", subject: `Your Bhumi Blend Organics order #${order.number} has been shipped` });
    expect(mail.outbox[0]!.html).toContain("EE123456789IN");
    expect(mail.outbox[0]!.html).toContain("India Post");
    expect(mail.outbox[0]!.html).toContain("Aloe Pure Shampoo");
    expect(mail.outbox[0]!.attachments).toEqual([expect.objectContaining({ cid: "bb-logo" })]);
    expect(await notes(order.number)).toContain("Order-shipped email sent to shopper@example.com.");
    // the answer already carries that note, so the admin screen shows it without a reload
    expect(response.body.order.notes.map((note: { text: string }) => note.text)).toContain("Order-shipped email sent to shopper@example.com.");
    expect(response.body.order.status).toBe("shipped");
  });

  it("emails the customer when it becomes Delivered, and says it is Delivered (the admin's old 'Completed')", async () => {
    const order = await paidOrder();
    await patch(order.number, { status: "shipped" }).expect(200);
    mail.outbox.length = 0;
    const response = await patch(order.number, { status: "completed" }).expect(200);

    expect(mail.outbox).toHaveLength(1);
    expect(mail.outbox[0]).toMatchObject({ to: "buyer@example.com", subject: `Your Bhumi Blend Organics order #${order.number} has been delivered` });
    expect(mail.outbox[0]!.html).toContain("Your order has been delivered");
    expect(await notes(order.number)).toContain("Order-delivered email sent to buyer@example.com.");
    expect(await notes(order.number)).toContain("Order status changed from Shipped to Delivered.");
    expect(response.body.order.status).toBe("completed");
  });

  it("sends each email once per order, however often the status goes back and forth or is set again", async () => {
    const order = await paidOrder();
    await patch(order.number, { status: "shipped" }).expect(200);
    await patch(order.number, { status: "shipped" }).expect(200); // not a change
    await patch(order.number, { status: "completed" }).expect(200);
    await patch(order.number, { status: "shipped" }).expect(200); // back again
    await patch(order.number, { status: "completed" }).expect(200);
    expect(mail.outbox.map((message) => message.subject)).toEqual([
      `Your Bhumi Blend Organics order #${order.number} has been shipped`,
      `Your Bhumi Blend Organics order #${order.number} has been delivered`,
    ]);
  });

  it("can go straight to Delivered without a shipped email", async () => {
    const order = await paidOrder();
    await patch(order.number, { status: "completed" }).expect(200);
    expect(mail.outbox.map((message) => message.subject)).toEqual([`Your Bhumi Blend Organics order #${order.number} has been delivered`]);
  });

  it("sends nothing for any other change: processing, a tracking-only save, cancelled, refunded", async () => {
    const processing = await paidOrder();
    await patch(processing.number, { status: "shipped" }).expect(200);
    mail.outbox.length = 0;
    await patch(processing.number, { status: "processing" }).expect(200);
    await patch(processing.number, { tracking: { carrier: "India Post", trackingNumber: "AB1" } }).expect(200);
    const cancelled = await paidOrder();
    await patch(cancelled.number, { status: "cancelled" }).expect(200);
    const refunded = await paidOrder();
    await patch(refunded.number, { status: "refunded" }).expect(200);
    expect(mail.outbox).toHaveLength(0);
  });

  it("works for an order that was never paid online (Razorpay isn't connected, or the owner was paid another way)", async () => {
    const order = await place("unpaid@example.com");
    mail.outbox.length = 0;
    const shipped = await patch(order.number, { status: "shipped" }).expect(200);
    expect(shipped.body.order).toMatchObject({ status: "shipped", paymentStatus: "pending" });
    expect(mail.outbox.map((message) => [message.to, message.subject])).toEqual([["unpaid@example.com", `Your Bhumi Blend Organics order #${order.number} has been shipped`]]);

    const delivered = await patch(order.number, { status: "completed" }).expect(200);
    expect(delivered.body.order).toMatchObject({ status: "completed", paymentStatus: "pending" });
    expect(mail.outbox.map((message) => message.subject)).toContain(`Your Bhumi Blend Organics order #${order.number} has been delivered`);
  });

  it("still sends nothing, and changes nothing, for a change that is refused (a cancelled order is final)", async () => {
    const order = await place();
    await patch(order.number, { status: "cancelled" }).expect(200);
    mail.outbox.length = 0;
    const refused = await patch(order.number, { status: "shipped" });
    expect(refused.status).toBe(409);
    expect(mail.outbox).toHaveLength(0);
    expect((await stored(order.number))?.fulfilmentStatus).toBe("cancelled");
  });

  it("sends nothing when the email is switched off in the admin, but still changes the status", async () => {
    await Setting.updateOne({ _id: "general" }, { $set: { shippedOrderEmail: { enabled: false } } }, { upsert: true });
    const order = await paidOrder();
    const response = await patch(order.number, { status: "shipped" }).expect(200);
    expect(response.body.order.status).toBe("shipped");
    expect(mail.outbox).toHaveLength(0);
    // switching it back on later still sends it the first time the status changes to Shipped
    await Setting.updateOne({ _id: "general" }, { $set: { shippedOrderEmail: { enabled: true } } });
    await patch(order.number, { status: "processing" }).expect(200);
    await patch(order.number, { status: "shipped" }).expect(200);
    expect(mail.outbox).toHaveLength(1);
  });

  it("uses the subject, heading and format saved in the admin", async () => {
    await Setting.updateOne({ _id: "general" }, { $set: { deliveredOrderEmail: { subject: "#{order_number} arrived", heading: "It arrived", format: "plain" } } }, { upsert: true });
    const order = await paidOrder();
    await patch(order.number, { status: "completed" }).expect(200);
    expect(mail.outbox[0]!.subject).toBe(`#${order.number} arrived`);
    expect(mail.outbox[0]!.html).toBeUndefined(); // plain text only
    expect(mail.outbox[0]!.text).toContain("It arrived");
  });

  it("emails every order in a bulk change, one email each, and none for the ones that were refused", async () => {
    const first = await paidOrder("one@example.com");
    const second = await paidOrder("two@example.com");
    const cancelled = await place("three@example.com");
    await patch(cancelled.number, { status: "cancelled" }).expect(200);
    mail.outbox.length = 0;
    const response = await ctx.api.post("/api/admin/orders/bulk").set(auth).send({ numbers: [first.number, second.number, cancelled.number], status: "shipped" }).expect(200);
    expect(response.body.updated).toBe(2);
    expect(response.body.skipped).toEqual([expect.objectContaining({ number: cancelled.number })]);
    expect(mail.outbox.map((message) => message.to).sort()).toEqual(["one@example.com", "two@example.com"]);

    mail.outbox.length = 0;
    await ctx.api.post("/api/admin/orders/bulk").set(auth).send({ numbers: [first.number, second.number], status: "completed" }).expect(200);
    expect(mail.outbox.map((message) => message.subject).sort()).toEqual([
      `Your Bhumi Blend Organics order #${first.number} has been delivered`,
      `Your Bhumi Blend Organics order #${second.number} has been delivered`,
    ].sort());
    // and a second bulk run sends nothing more
    mail.outbox.length = 0;
    await ctx.api.post("/api/admin/orders/bulk").set(auth).send({ numbers: [first.number, second.number], status: "completed" }).expect(200);
    expect(mail.outbox).toHaveLength(0);
  });

  it("never fails the admin's change because the email could not be sent: it is written on the order", async () => {
    const order = await paidOrder();
    mail.failNext();
    const response = await patch(order.number, { status: "shipped" }).expect(200);
    expect(response.body.order.status).toBe("shipped");
    expect(await notes(order.number)).toContain("The order-shipped email could not be sent to buyer@example.com.");
    // nothing is marked as sent, so a later change to Shipped can try again
    expect((await stored(order.number))?.shippedEmailSentAt).toBeUndefined();
    await patch(order.number, { status: "processing" }).expect(200);
    await patch(order.number, { status: "shipped" }).expect(200);
    expect(mail.outbox).toHaveLength(1);
  });

  it("does not let the customer see that these emails exist: the order notes about them stay private", async () => {
    const order = await paidOrder();
    await patch(order.number, { status: "shipped" }).expect(200);
    const mine = (await ctx.api.get(`/api/account/orders/${order.number}`).set(await customerHeader(ctx)).expect(200)).body.order;
    expect(JSON.stringify(mine)).not.toContain("email sent");
  });
});
