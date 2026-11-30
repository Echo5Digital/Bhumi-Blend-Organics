import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Order } from "../src/models/Order.js";
import { Product } from "../src/models/Product.js";
import { createRazorpayGateway, describePayments } from "../src/services/payments.js";
import { adminHeader, customerHeader, fakeGateway, fakeNotifier, paymentSignature, refundEvent, startTestApp, validAddress, webhookSignature } from "./helpers.js";

// The Razorpay workflows beyond "pay for an order": real refunds from the admin, refunds made in the
// Razorpay dashboard coming back through the webhook, paying for an unpaid order later from My Account,
// and the start-up check of the keys. Nothing here reaches Razorpay: its API is stubbed or faked.

describe("the Razorpay gateway (Razorpay's API is stubbed)", () => {
  const keys = { RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "the-secret", RAZORPAY_WEBHOOK_SECRET: "the-hook" };
  const stubFetch = (answer: { status?: number; body?: unknown } | Error) => {
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => {
      if (answer instanceof Error) throw answer;
      return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
    });
    vi.stubGlobal("fetch", fn);
    return fn;
  };
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // Razorpay's refusals are logged on purpose
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("creates an order with the amount, currency and receipt, signed with the key", async () => {
    const fetchMock = stubFetch({ body: { id: "order_1", amount: 59_900, currency: "INR" } });
    const order = await createRazorpayGateway(keys).createOrder({ amountPaise: 59_900, receipt: "BB-20001", notes: { orderNumber: "20001" } });
    expect(order).toEqual({ id: "order_1", amount: 59_900, currency: "INR" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.razorpay.com/v1/orders");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("rzp_test_abc:the-secret").toString("base64")}`);
    expect(JSON.parse(String(init?.body))).toEqual({ amount: 59_900, currency: "INR", receipt: "BB-20001", notes: { orderNumber: "20001" } });
  });

  it("keeps Razorpay's reason away from the shopper when an order can't be created", async () => {
    stubFetch({ status: 400, body: { error: { description: "Authentication failed for account acc_SECRET123" } } });
    await expect(createRazorpayGateway(keys).createOrder({ amountPaise: 100, receipt: "BB-1" })).rejects.toMatchObject({
      status: 502,
      code: "PAYMENT_GATEWAY_ERROR",
      message: "The payment provider could not start this payment. Please try again.",
    });
  });

  it("refunds a payment: right address, amount in paise, normal speed", async () => {
    const fetchMock = stubFetch({ body: { id: "rfnd_1", status: "processed", amount: 59_900 } });
    const refund = await createRazorpayGateway(keys).refundPayment({ paymentId: "pay_ABC", amountPaise: 59_900, notes: { orderNumber: "20001" } });
    expect(refund).toEqual({ id: "rfnd_1", status: "processed", amount: 59_900 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.razorpay.com/v1/payments/pay_ABC/refund");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ amount: 59_900, speed: "normal", notes: { orderNumber: "20001" } });
  });

  it("tells the admin why Razorpay refused a refund", async () => {
    stubFetch({ status: 400, body: { error: { description: "The payment has been fully refunded already" } } });
    await expect(createRazorpayGateway(keys).refundPayment({ paymentId: "pay_ABC", amountPaise: 100 })).rejects.toMatchObject({
      status: 502,
      code: "REFUND_FAILED",
      message: expect.stringContaining("The payment has been fully refunded already"),
    });
  });

  it("can't refund, or create anything, without keys", async () => {
    const fetchMock = stubFetch({});
    const bare = createRazorpayGateway({ RAZORPAY_KEY_ID: undefined, RAZORPAY_KEY_SECRET: undefined, RAZORPAY_WEBHOOK_SECRET: undefined });
    await expect(bare.refundPayment({ paymentId: "pay_ABC" })).rejects.toMatchObject({ status: 503, code: "PAYMENTS_NOT_CONFIGURED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("checks the keys: test mode, live mode, rejected, unreachable, missing", async () => {
    stubFetch({ body: { items: [] } });
    expect(await createRazorpayGateway(keys).checkCredentials()).toEqual({ status: "ok", mode: "test" });
    expect(await createRazorpayGateway({ ...keys, RAZORPAY_KEY_ID: "rzp_live_abc" }).checkCredentials()).toEqual({ status: "ok", mode: "live" });

    stubFetch({ status: 401, body: { error: { description: "Authentication failed" } } });
    expect(await createRazorpayGateway(keys).checkCredentials()).toEqual({ status: "rejected" });

    stubFetch({ status: 500 });
    expect(await createRazorpayGateway(keys).checkCredentials()).toMatchObject({ status: "unreachable" });

    stubFetch(new Error("getaddrinfo ENOTFOUND api.razorpay.com"));
    expect(await createRazorpayGateway(keys).checkCredentials()).toMatchObject({ status: "unreachable", detail: expect.stringContaining("ENOTFOUND") });

    const fetchMock = stubFetch({});
    expect(await createRazorpayGateway({ RAZORPAY_KEY_ID: undefined, RAZORPAY_KEY_SECRET: undefined, RAZORPAY_WEBHOOK_SECRET: undefined }).checkCredentials()).toEqual({ status: "not-configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("describes the payment set-up in plain words at start-up", async () => {
    const say = async (gateway: Parameters<typeof describePayments>[0], webhook?: string) => (await describePayments(gateway, { RAZORPAY_WEBHOOK_SECRET: webhook })).join("\n");

    stubFetch({ body: {} });
    expect(await say(createRazorpayGateway(keys), "the-hook")).toMatch(/accepted the keys\. TEST mode: no real money\.$/);
    expect(await say(createRazorpayGateway({ ...keys, RAZORPAY_KEY_ID: "rzp_live_abc" }), "the-hook")).toContain("LIVE mode: real money");
    expect(await say(createRazorpayGateway(keys), undefined)).toContain("RAZORPAY_WEBHOOK_SECRET is empty");

    stubFetch({ status: 401 });
    expect(await say(createRazorpayGateway(keys), "the-hook")).toContain("REJECTED the keys");

    const bare = createRazorpayGateway({ RAZORPAY_KEY_ID: undefined, RAZORPAY_KEY_SECRET: undefined, RAZORPAY_WEBHOOK_SECRET: undefined });
    expect(await say(bare)).toContain("pending payment");
  });
});

describe("refunds, refund webhooks and pay-later (through the app)", () => {
  const gw = fakeGateway();
  const notified = fakeNotifier();
  let ctx: Awaited<ReturnType<typeof startTestApp>>;
  let auth: { Authorization: string };

  beforeAll(async () => {
    ctx = await startTestApp({ payments: gw.gateway, notifier: notified.notifier });
    auth = await adminHeader(ctx.api);
  });
  afterAll(() => ctx.stop());
  beforeEach(async () => {
    await Order.deleteMany({});
    await Product.updateMany({}, { $unset: { stockQuantity: "" }, $set: { inStock: true, isActive: true } });
    gw.refunds.length = 0;
    gw.state.failRefund = false;
    notified.calls.length = 0;
  });

  const SLUG = "aloe-pure-shampoo";
  type Placed = { number: number; token: string; razorpayOrderId: string; total: number };

  async function place(email = "shopper@example.com", qty = 1): Promise<Placed> {
    const response = await ctx.api.post("/api/orders").set(await customerHeader(ctx, email)).send({ items: [{ slug: SLUG, qty }], email, shipping: validAddress });
    expect(response.status).toBe(201);
    return { number: response.body.order.number, token: response.body.accessToken, razorpayOrderId: response.body.payment.razorpayOrderId, total: response.body.order.total };
  }
  const paymentIdOf = (order: Placed) => `pay_${order.number}`;
  const verifyBody = (order: Placed) => ({
    razorpay_order_id: order.razorpayOrderId,
    razorpay_payment_id: paymentIdOf(order),
    razorpay_signature: paymentSignature(order.razorpayOrderId, paymentIdOf(order)),
  });
  async function pay(order: Placed, token = order.token) {
    await ctx.api.post(`/api/orders/${order.number}/verify-payment`).set("X-Order-Token", token).send(verifyBody(order)).expect(200);
  }
  const patch = (number: number, body: object) => ctx.api.patch(`/api/admin/orders/${number}`).set(auth).send(body);
  const detail = async (number: number) => (await ctx.api.get(`/api/admin/orders/${number}`).set(auth).expect(200)).body.order;
  const stockOf = async () => (await Product.findOne({ slug: SLUG }).lean())?.stockQuantity;
  const noteTexts = (order: { notes: { text: string }[] }) => order.notes.map((note) => note.text);

  describe("refunding from the admin", () => {
    it("sends the whole amount back through Razorpay and records the refund on the order", async () => {
      const order = await place("shopper@example.com", 2);
      await pay(order);
      await patch(order.number, { status: "refunded" }).expect(200);

      expect(gw.refunds).toEqual([{ id: "rfnd_test_1", paymentId: paymentIdOf(order), amountPaise: Math.round(order.total * 100) }]);
      const seen = await detail(order.number);
      expect(seen.status).toBe("refunded");
      expect(seen.payment.refundId).toBe("rfnd_test_1");
      expect(noteTexts(seen).some((text) => text.includes("started with Razorpay (rfnd_test_1)"))).toBe(true);
      expect((await Order.findOne({ number: order.number }))?.payment?.refundedAt).toBeInstanceOf(Date);
    });

    it("changes nothing when Razorpay refuses (order, stock, notes)", async () => {
      await Product.updateOne({ slug: SLUG }, { stockQuantity: 5 });
      const order = await place();
      await pay(order);
      expect(await stockOf()).toBe(4);
      const notesBefore = (await detail(order.number)).notes.length;

      gw.state.failRefund = true;
      const response = await patch(order.number, { status: "refunded" });
      expect(response.status).toBe(502);
      expect(response.body.error.code).toBe("REFUND_FAILED");
      expect(response.body.error.message).toContain("fully refunded already");

      const seen = await detail(order.number);
      expect(seen.status).toBe("processing");
      expect(seen.payment.refundId).toBeUndefined();
      expect(seen.notes).toHaveLength(notesBefore);
      expect(await stockOf()).toBe(4); // not given back
      expect(gw.refunds).toEqual([]);
    });

    it("only records the status for an order with no Razorpay payment on record (an imported one)", async () => {
      const order = await place();
      await pay(order);
      await Order.updateOne({ number: order.number }, { $unset: { "payment.razorpayPaymentId": "" } });
      await patch(order.number, { status: "refunded" }).expect(200);
      expect(gw.refunds).toEqual([]);
      expect((await detail(order.number)).status).toBe("refunded");
    });

    it("refunds each order of a bulk action through Razorpay, and reports one that Razorpay refuses", async () => {
      const first = await place("a@example.com");
      const second = await place("b@example.com");
      await pay(first);
      await pay(second);

      const done = await ctx.api.post("/api/admin/orders/bulk").set(auth).send({ numbers: [first.number], status: "refunded" }).expect(200);
      expect(done.body).toEqual({ updated: 1, skipped: [] });
      expect(gw.refunds.map((refund) => refund.paymentId)).toEqual([paymentIdOf(first)]);

      gw.state.failRefund = true;
      const refused = await ctx.api.post("/api/admin/orders/bulk").set(auth).send({ numbers: [second.number], status: "refunded" }).expect(200);
      expect(refused.body.updated).toBe(0);
      expect(refused.body.skipped).toEqual([{ number: second.number, reason: expect.stringContaining("fully refunded already") }]);
      expect((await detail(second.number)).status).toBe("processing");
    });

    it("never touches Razorpay for a status that isn't a refund", async () => {
      const order = await place();
      await pay(order);
      await patch(order.number, { status: "shipped" }).expect(200);
      await patch(order.number, { status: "completed" }).expect(200);
      expect(gw.refunds).toEqual([]);
    });
  });

  describe("refund events from Razorpay (the webhook)", () => {
    const send = (raw: string, signature = webhookSignature(raw)) =>
      ctx.api.post("/api/webhooks/razorpay").set("Content-Type", "application/json").set("X-Razorpay-Signature", signature).send(raw);

    it("a refund made in the Razorpay dashboard marks the order refunded and puts the stock back, once", async () => {
      await Product.updateOne({ slug: SLUG }, { stockQuantity: 5 });
      const order = await place();
      await pay(order);
      expect(await stockOf()).toBe(4);
      notified.calls.length = 0;

      const event = refundEvent("refund.processed", { id: "rfnd_dash", paymentId: paymentIdOf(order), amountPaise: Math.round(order.total * 100) });
      expect((await send(event)).status).toBe(200);

      const stored = await Order.findOne({ number: order.number });
      expect(stored?.paymentStatus).toBe("refunded");
      expect(stored?.payment?.refundId).toBe("rfnd_dash");
      expect(stored?.payment?.refundProcessedAt).toBeInstanceOf(Date);
      expect(await stockOf()).toBe(5);
      expect(noteTexts(stored!).filter((text) => text.includes("Refunded from the Razorpay dashboard"))).toHaveLength(1);
      expect(notified.calls).toEqual([["catalog"]]);

      // Razorpay retries webhooks: the same event again changes nothing
      expect((await send(event)).status).toBe(200);
      const again = await Order.findOne({ number: order.number });
      expect(again?.notes).toHaveLength(stored!.notes.length);
      expect(await stockOf()).toBe(5);
      expect(notified.calls).toHaveLength(1);
    });

    it("after a refund made from the admin, records that the money is on its way (once)", async () => {
      const order = await place();
      await pay(order);
      await patch(order.number, { status: "refunded" }).expect(200);
      expect((await Order.findOne({ number: order.number }))?.payment?.refundProcessedAt).toBeUndefined();

      const event = refundEvent("refund.processed", { id: "rfnd_test_1", paymentId: paymentIdOf(order), amountPaise: Math.round(order.total * 100) });
      await send(event).then((response) => expect(response.status).toBe(200));
      await send(event);

      const stored = await Order.findOne({ number: order.number });
      expect(stored?.payment?.refundProcessedAt).toBeInstanceOf(Date);
      expect(noteTexts(stored!).filter((text) => text.includes("finished refund rfnd_test_1"))).toHaveLength(1);
      expect(stored?.paymentStatus).toBe("refunded");
    });

    it("only notes a part refund: the order stays paid", async () => {
      const order = await place();
      await pay(order);
      await send(refundEvent("refund.processed", { id: "rfnd_part", paymentId: paymentIdOf(order), amountPaise: 100 }));
      const stored = await Order.findOne({ number: order.number });
      expect(stored?.paymentStatus).toBe("paid");
      expect(noteTexts(stored!).some((text) => text.includes("Part refund of ₹1.00 (rfnd_part)"))).toBe(true);
    });

    it("a failed refund leaves a warning note and changes nothing else", async () => {
      const order = await place();
      await pay(order);
      const event = refundEvent("refund.failed", { id: "rfnd_bad", paymentId: paymentIdOf(order), amountPaise: Math.round(order.total * 100) });
      await send(event);
      await send(event);
      const stored = await Order.findOne({ number: order.number });
      expect(stored?.paymentStatus).toBe("paid");
      expect(noteTexts(stored!).filter((text) => text.includes("could not complete refund rfnd_bad"))).toHaveLength(1);
    });

    it("answers 200 for a refund of a payment it doesn't know, and 400 for a bad signature", async () => {
      const unknown = refundEvent("refund.processed", { id: "rfnd_x", paymentId: "pay_unknown", amountPaise: 100 });
      expect((await send(unknown)).status).toBe(200);
      expect((await send(unknown, "f".repeat(64))).status).toBe(400);
    });
  });

  describe("paying for an unpaid order later (My Account)", () => {
    const listOrders = async (email: string) => (await ctx.api.get("/api/account/orders").set(await customerHeader(ctx, email)).expect(200)).body.items as { number: number; canPay: boolean }[];
    const payLater = async (number: number, email = "shopper@example.com") => ctx.api.post(`/api/account/orders/${number}/pay`).set(await customerHeader(ctx, email));

    it("offers Pay now, hands out a fresh token for the same Razorpay payment, and the order can then be paid", async () => {
      const order = await place();
      expect((await listOrders("shopper@example.com")).find((item) => item.number === order.number)?.canPay).toBe(true);

      const response = await payLater(order.number);
      expect(response.status).toBe(200);
      expect(response.body.payment).toMatchObject({ keyId: "rzp_test_key", razorpayOrderId: order.razorpayOrderId, amountPaise: Math.round(order.total * 100), currency: "INR" });
      expect(response.body.order.number).toBe(order.number);
      const freshToken = response.body.accessToken as string;
      expect(freshToken).not.toBe(order.token);

      // the checkout tab's old token no longer works; the new one does
      await ctx.api.get(`/api/orders/${order.number}`).set("X-Order-Token", order.token).expect(404);
      await ctx.api.get(`/api/orders/${order.number}`).set("X-Order-Token", freshToken).expect(200);

      await pay(order, freshToken);
      expect((await Order.findOne({ number: order.number }))?.paymentStatus).toBe("paid");
      expect((await listOrders("shopper@example.com")).find((item) => item.number === order.number)?.canPay).toBe(false);
      expect((await payLater(order.number)).body.error.code).toBe("ORDER_NOT_PAYABLE");
    });

    it("is only for the shopper's own order, and needs a login", async () => {
      const order = await place();
      expect((await payLater(order.number, "someone-else@example.com")).status).toBe(404);
      expect((await ctx.api.post(`/api/account/orders/${order.number}/pay`)).status).toBe(401);
      expect((await payLater(999_999)).status).toBe(404);
    });

    it("refuses an order the shopper cancelled", async () => {
      const order = await place();
      await ctx.api.post(`/api/orders/${order.number}/cancel`).set("X-Order-Token", order.token).expect(200);
      const response = await payLater(order.number);
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("ORDER_NOT_PAYABLE");
    });

    it("doesn't offer it for an order that has no Razorpay payment (placed before the keys existed)", async () => {
      const order = await place();
      await Order.updateOne({ number: order.number }, { $unset: { "payment.razorpayOrderId": "" } });
      expect((await listOrders("shopper@example.com")).find((item) => item.number === order.number)?.canPay).toBe(false);
      expect((await payLater(order.number)).body.error.code).toBe("ORDER_NOT_PAYABLE");
    });
  });
});
