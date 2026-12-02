import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Order } from "../src/models/Order.js";
import { DEFAULT_SETTINGS, Setting, type Settings } from "../src/models/Setting.js";
import { canDownloadInvoice, invoiceModel, renderInvoice } from "../src/services/invoice.js";
import type { EmailOrder } from "../src/services/emailParts.js";
import { adminHeader, customerHeader, fakeGateway, fakeMailer, paymentSignature, startTestApp, validAddress } from "./helpers.js";

// "Download invoice" in My Account → Orders: the PDF the shopper gets once the admin has marked the order Delivered.

const shop: Settings = {
  ...DEFAULT_SETTINGS,
  storeName: "Bhumi Blend Organics",
  address: { line1: "64/5434-B Kathrikkadavu Road", line2: "Kaloor", city: "Kochi", state: "Kerala", pin: "682017", country: "India" },
  contactEmail: "hello@bhumiblend.com",
  contactPhone: "+91 89214 10904",
};

const address = { ...validAddress, country: "India" };

function order(extra: Partial<EmailOrder> = {}): EmailOrder {
  return {
    number: 10023,
    createdAt: new Date("2026-02-12T08:30:00Z"),
    email: "asha@example.com",
    items: [
      { name: "Root Revival Hair Oil", size: "100 ml", qty: 2, unitPrice: 799, lineTotal: 1598 },
      { name: "Aloe Pure Shampoo", qty: 1, unitPrice: 349.5, lineTotal: 349.5 },
    ],
    shipping: address,
    billing: address,
    billingSameAsShipping: true,
    coupon: null,
    subtotal: 1947.5,
    discountTotal: 0,
    shippingTotal: 0,
    total: 1947.5,
    paymentStatus: "paid",
    ...extra,
  };
}

const pages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type \/Page(?!s)/g) ?? []).length;

describe("who gets an invoice", () => {
  it("is a delivered order, and not one whose money went back", () => {
    expect(canDownloadInvoice({ fulfilmentStatus: "delivered", paymentStatus: "paid" })).toBe(true);
    // every order is unpaid until Razorpay is connected, and the shop still delivers those
    expect(canDownloadInvoice({ fulfilmentStatus: "delivered", paymentStatus: "pending" })).toBe(true);
    expect(canDownloadInvoice({ fulfilmentStatus: "delivered", paymentStatus: "refunded" })).toBe(false);
    for (const fulfilmentStatus of ["new", "processing", "shipped", "cancelled"]) {
      expect(canDownloadInvoice({ fulfilmentStatus, paymentStatus: "paid" })).toBe(false);
    }
  });
});

describe("what the invoice says", () => {
  it("uses the order number as the invoice number and the Indian-time date", () => {
    const model = invoiceModel(order({ createdAt: new Date("2026-02-12T20:00:00Z") }), shop); // 1:30 am on the 13th in India
    expect(model.invoiceNumber).toBe("10023");
    expect(model.orderDate).toBe("13 February 2026");
  });

  it("names the shop, its address and contact details, from Settings", () => {
    const { from } = invoiceModel(order(), shop);
    expect(from).toEqual(["Bhumi Blend Organics", "64/5434-B Kathrikkadavu Road", "Kaloor", "Kochi 682017", "Kerala", "+91 89214 10904", "hello@bhumiblend.com"]);
  });

  it("is still fine when the shop's address has not been filled in", () => {
    const { from } = invoiceModel(order(), DEFAULT_SETTINGS);
    expect(from).toEqual(["Bhumi Blend Organics"]);
  });

  it("shows who it is billed to with their email and phone", () => {
    const { billTo, shipTo } = invoiceModel(order(), shop);
    expect(billTo).toEqual(["Asha Nair", "12 Temple Road", "Kochi 682001", "Kerala", "India", "asha@example.com", "98765 43210"]);
    expect(shipTo).toBeNull(); // same place: no second address
  });

  it("adds a Ship to address only when the parcel went somewhere else", () => {
    const elsewhere = { ...address, firstName: "Meera", line1: "7 Beach Road", city: "Alappuzha", pin: "688001" };
    const { billTo, shipTo } = invoiceModel(order({ billingSameAsShipping: false, shipping: elsewhere }), shop);
    expect(billTo[0]).toBe("Asha Nair");
    expect(shipTo?.slice(0, 3)).toEqual(["Meera Nair", "7 Beach Road", "Alappuzha 688001"]);
  });

  it("lists every item with its size, quantity, price and line total", () => {
    const { items } = invoiceModel(order(), shop);
    expect(items).toEqual([
      { no: 1, name: "Root Revival Hair Oil", detail: "100 ml", qty: 2, unitPrice: "₹799.00", total: "₹1,598.00" },
      { no: 2, name: "Aloe Pure Shampoo", detail: undefined, qty: 1, unitPrice: "₹349.50", total: "₹349.50" },
    ]);
  });

  it("totals: subtotal, shipping (Free when nothing was charged) and total", () => {
    expect(invoiceModel(order(), shop).totals).toEqual([
      { label: "Subtotal", value: "₹1,947.50" },
      { label: "Shipping", value: "Free" },
      { label: "Total", value: "₹1,947.50", strong: true },
    ]);
  });

  it("shows the coupon discount with its code, and a shipping charge when there was one", () => {
    const { totals } = invoiceModel(order({ coupon: { code: "WELCOME10", discount: 194.75 }, discountTotal: 194.75, shippingTotal: 60, total: 1812.75 }), shop);
    expect(totals).toEqual([
      { label: "Subtotal", value: "₹1,947.50" },
      { label: "Discount (WELCOME10)", value: "−₹194.75" },
      { label: "Shipping", value: "₹60.00" },
      { label: "Total", value: "₹1,812.75", strong: true },
    ]);
  });

  it("says whether it was paid, and how", () => {
    expect(invoiceModel(order(), shop)).toMatchObject({ paymentStatus: "Paid", paymentMethod: "Credit Card/Debit Card/UPI/NetBanking" });
    expect(invoiceModel(order({ paymentStatus: "pending" }), shop).paymentStatus).toBe("Pending");
  });

  it("carries the customer's note only when they wrote one", () => {
    expect(invoiceModel(order(), shop).note).toBeUndefined();
    expect(invoiceModel(order({ note: "   " }), shop).note).toBeUndefined();
    expect(invoiceModel(order({ note: " Leave it with the guard. " }), shop).note).toBe("Leave it with the guard.");
  });
});

describe("the PDF itself", () => {
  it("is a real one-page PDF for an ordinary order", async () => {
    const pdf = await renderInvoice(invoiceModel(order({ note: "Please ring the bell twice." }), shop));
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.subarray(-6).toString()).toContain("%%EOF");
    expect(pages(pdf)).toBe(1);
  });

  it("carries on to more pages for a very long order instead of running off the page", async () => {
    const items = Array.from({ length: 40 }, (_, index) => ({ name: `Product ${index + 1}`, size: "50 g", qty: 1, unitPrice: 100, lineTotal: 100 }));
    const pdf = await renderInvoice(invoiceModel(order({ items, subtotal: 4000, total: 4000 }), shop));
    expect(pages(pdf)).toBeGreaterThan(1);
  });

  it("copes with long names, odd characters and a long note", async () => {
    const pdf = await renderInvoice(
      invoiceModel(order({ items: [{ name: "Kumkumadi ".repeat(30) + "तेल ₹ — “quotes” & <tags>", qty: 1, unitPrice: 1, lineTotal: 1 }], note: "x ".repeat(600) }), shop),
    );
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });
});

describe("GET /api/account/orders/:number/invoice", () => {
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
  });

  async function place(email = "shopper@example.com") {
    const response = await ctx.api.post("/api/orders").set(await customerHeader(ctx, email)).send({ items: [{ slug: "aloe-pure-shampoo", qty: 1 }], email, shipping: validAddress }).expect(201);
    return { number: response.body.order.number as number, token: response.body.accessToken as string, razorpayOrderId: response.body.payment.razorpayOrderId as string };
  }
  async function pay(placed: Awaited<ReturnType<typeof place>>) {
    await ctx.api
      .post(`/api/orders/${placed.number}/verify-payment`)
      .set("X-Order-Token", placed.token)
      .send({ razorpay_order_id: placed.razorpayOrderId, razorpay_payment_id: `pay_${placed.number}`, razorpay_signature: paymentSignature(placed.razorpayOrderId, `pay_${placed.number}`) })
      .expect(200);
  }
  const setStatus = (number: number, status: string) => ctx.api.patch(`/api/admin/orders/${number}`).set(auth).send({ status }).expect(200);
  const invoice = async (number: number | string, email = "shopper@example.com") =>
    ctx.api
      .get(`/api/account/orders/${number}/invoice`)
      .set(await customerHeader(ctx, email))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      });

  it("needs a login", async () => {
    const { number } = await place();
    await setStatus(number, "completed");
    const response = await ctx.api.get(`/api/account/orders/${number}/invoice`);
    expect(response.status).toBe(401);
  });

  it("gives the shopper a PDF once the order has been delivered", async () => {
    const placed = await place();
    await pay(placed);
    await setStatus(placed.number, "completed");

    const response = await invoice(placed.number);
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("application/pdf");
    expect(response.headers["content-disposition"]).toBe(`attachment; filename="Invoice-${placed.number}.pdf"`);
    expect(response.headers["cache-control"]).toContain("no-store");
    const pdf = response.body as Buffer;
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(Number(response.headers["content-length"])).toBe(pdf.length);
  });

  it("also works for a delivered order that was never paid online (the shop delivers those too)", async () => {
    const { number } = await place();
    await setStatus(number, "completed");
    const response = await invoice(number);
    expect(response.status).toBe(200);
    expect((response.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("is not ready before delivery: new, shipped", async () => {
    const placed = await place();
    await pay(placed);
    for (const status of [undefined, "shipped"]) {
      if (status) await setStatus(placed.number, status);
      const response = await ctx.api.get(`/api/account/orders/${placed.number}/invoice`).set(await customerHeader(ctx));
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("INVOICE_NOT_AVAILABLE");
    }
  });

  it("is not offered for a delivered order whose money was refunded", async () => {
    const placed = await place();
    await pay(placed);
    await setStatus(placed.number, "completed");
    await Order.updateOne({ number: placed.number }, { paymentStatus: "refunded" });
    const response = await ctx.api.get(`/api/account/orders/${placed.number}/invoice`).set(await customerHeader(ctx));
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("INVOICE_NOT_AVAILABLE");
  });

  it("only the shopper's own orders: someone else's, or one that does not exist, is not found", async () => {
    const { number } = await place("shopper@example.com");
    await setStatus(number, "completed");

    const other = await ctx.api.get(`/api/account/orders/${number}/invoice`).set(await customerHeader(ctx, "other@example.com"));
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe("ORDER_NOT_FOUND");

    for (const missing of ["99999", "abc", "1.5"]) {
      const response = await ctx.api.get(`/api/account/orders/${missing}/invoice`).set(await customerHeader(ctx));
      expect(response.status).toBe(404);
    }
  });
});
