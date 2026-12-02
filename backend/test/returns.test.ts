import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Order } from "../src/models/Order.js";
import { ReturnRequest } from "../src/models/ReturnRequest.js";
import { MAX_RETURN_FILE, canRequestReturn, cleanFilename, sniffFile } from "../src/services/returnRequests.js";
import { adminHeader, customerHeader, fakeGateway, fakeMailer, startTestApp, validAddress } from "./helpers.js";

// "Return" in My Account → Orders: the popup form's request (name, email, order reference or a receipt, message)
// and the admin's Returns screen where it lands.

const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 2)]);
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0, 0, 0]), Buffer.from("WEBP"), Buffer.alloc(30, 3)]);

describe("what is accepted", () => {
  it("lets a delivered order be returned, and nothing else", () => {
    expect(canRequestReturn({ fulfilmentStatus: "delivered", paymentStatus: "paid" })).toBe(true);
    expect(canRequestReturn({ fulfilmentStatus: "delivered", paymentStatus: "pending" })).toBe(true);
    expect(canRequestReturn({ fulfilmentStatus: "delivered", paymentStatus: "refunded" })).toBe(false);
    for (const fulfilmentStatus of ["new", "processing", "shipped", "cancelled"]) {
      expect(canRequestReturn({ fulfilmentStatus, paymentStatus: "paid" })).toBe(false);
    }
  });

  it("knows a PDF, JPG, PNG and WebP by their first bytes, and nothing else", () => {
    expect(sniffFile(pdf)).toEqual({ contentType: "application/pdf", extension: "pdf" });
    expect(sniffFile(jpg)).toEqual({ contentType: "image/jpeg", extension: "jpg" });
    expect(sniffFile(png)).toEqual({ contentType: "image/png", extension: "png" });
    expect(sniffFile(webp)).toEqual({ contentType: "image/webp", extension: "webp" });
    expect(sniffFile(Buffer.from("just some text"))).toBeNull();
    expect(sniffFile(Buffer.from("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffFile(Buffer.alloc(0))).toBeNull();
    expect(sniffFile(Buffer.from("GIF89a......"))).toBeNull();
  });

  it("shows a file's name safely", () => {
    expect(cleanFilename("receipt.pdf", "pdf")).toBe("receipt.pdf");
    expect(cleanFilename("C:\\Users\\asha\\Desktop\\bill.png", "png")).toBe("bill.png");
    expect(cleanFilename("../../etc/passwd", "pdf")).toBe("passwd");
    expect(cleanFilename('a<b>"c".pdf', "pdf")).toBe("abc.pdf");
    expect(cleanFilename("", "jpg")).toBe("receipt.jpg");
    expect(cleanFilename(undefined, "pdf")).toBe("receipt.pdf");
    expect(cleanFilename("x".repeat(300) + ".pdf", "pdf").length).toBe(100);
  });
});

describe("sending a return request, and the admin's Returns screen", () => {
  const mail = fakeMailer();
  const gateway = fakeGateway();
  let ctx: Awaited<ReturnType<typeof startTestApp>>;
  let admin: { Authorization: string };
  beforeAll(async () => {
    ctx = await startTestApp({ payments: gateway.gateway, mailer: mail.mailer });
    admin = await adminHeader(ctx.api);
  });
  afterAll(() => ctx.stop());
  beforeEach(async () => {
    await Order.deleteMany({});
    await ReturnRequest.deleteMany({});
  });

  const form = { name: "Asha Nair", email: "asha@example.com", orderReference: "#10001", message: "The bottle arrived with a cracked cap." };

  async function place(email = "shopper@example.com") {
    const response = await ctx.api.post("/api/orders").set(await customerHeader(ctx, email)).send({ items: [{ slug: "aloe-pure-shampoo", qty: 1 }], email, shipping: validAddress }).expect(201);
    return response.body.order.number as number;
  }
  const setStatus = (number: number, status: string) => ctx.api.patch(`/api/admin/orders/${number}`).set(admin).send({ status }).expect(200);
  async function delivered(email?: string) {
    const number = await place(email);
    await setStatus(number, "completed");
    return number;
  }
  /** The popup's request: a multipart form. */
  async function sendReturn(number: number | string, fields: Record<string, string> = form, file?: { data: Buffer; name: string; type?: string }, email = "shopper@example.com") {
    let request = ctx.api.post(`/api/account/orders/${number}/return`).set(await customerHeader(ctx, email));
    for (const [key, value] of Object.entries(fields)) request = request.field(key, value);
    if (file) request = request.attach("file", file.data, { filename: file.name, contentType: file.type ?? "application/octet-stream" });
    return request;
  }

  describe("the shopper", () => {
    it("sends a request for a delivered order", async () => {
      const number = await delivered();
      const response = await sendReturn(number);
      expect(response.status).toBe(201);
      expect(response.body).toEqual({ status: "return_requested" });

      const saved = await ReturnRequest.findOne();
      expect(saved).toMatchObject({ order: number, name: "Asha Nair", email: "asha@example.com", orderReference: "#10001", message: "The bottle arrived with a cracked cap.", isHandled: false });
      expect(saved?.attachment?.filename).toBeUndefined();
      expect(saved?.customer).toBeTruthy();
    });

    it("does not need the order reference typed when the order is already known", async () => {
      const number = await delivered();
      const { orderReference: _ignored, ...withoutReference } = form;
      expect((await sendReturn(number, withoutReference)).status).toBe(201);
      expect((await ReturnRequest.findOne())?.orderReference).toBe("");
    });

    it("keeps a receipt that is a PDF or a photo, whatever name or type the browser claimed", async () => {
      const number = await delivered();
      for (const [data, name, contentType, expected] of [
        [pdf, "invoice.pdf", "application/pdf", "application/pdf"],
        [jpg, "photo.jpeg", "application/octet-stream", "image/jpeg"],
        [png, "scan.png", "image/png", "image/png"],
        [webp, "bill.webp", "image/webp", "image/webp"],
      ] as const) {
        await ReturnRequest.deleteMany({});
        const response = await sendReturn(number, form, { data, name, type: contentType });
        expect(response.status, name).toBe(201);
        const saved = await ReturnRequest.findOne().select("+attachment.data");
        expect(saved?.attachment).toMatchObject({ filename: name, contentType: expected, size: data.length });
        expect(Buffer.from(saved!.attachment!.data!).equals(data)).toBe(true);
      }
    });

    it("turns away a file that is not a PDF or a photo, even if it is called receipt.pdf, and saves nothing", async () => {
      const number = await delivered();
      const response = await sendReturn(number, form, { data: Buffer.from("<script>alert(1)</script>"), name: "receipt.pdf", type: "application/pdf" });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("UNSUPPORTED_FILE");
      expect(response.body.error.details[0].path).toBe("file");
      expect(await ReturnRequest.countDocuments()).toBe(0);
    });

    it("turns away a file over 8 MB, saying so, and saves nothing", async () => {
      const number = await delivered();
      const response = await sendReturn(number, form, { data: Buffer.concat([pdf, Buffer.alloc(MAX_RETURN_FILE)]), name: "huge.pdf", type: "application/pdf" });
      expect(response.status).toBe(413);
      expect(response.body.error).toMatchObject({ code: "FILE_TOO_LARGE", message: "That file is too large (8 MB at most)." });
      expect(await ReturnRequest.countDocuments()).toBe(0);
    });

    it("explains what is missing, all at once", async () => {
      const number = await delivered();
      const response = await sendReturn(number, { name: "  ", email: "nope", message: "no" });
      expect(response.status).toBe(400);
      const paths = response.body.error.details.map((d: { path: string }) => d.path);
      expect(paths).toEqual(expect.arrayContaining(["name", "email", "message"]));
      expect(await ReturnRequest.countDocuments()).toBe(0);
    });

    it("only for a delivered order", async () => {
      const number = await place();
      for (const status of [undefined, "shipped"]) {
        if (status) await setStatus(number, status);
        const response = await sendReturn(number);
        expect(response.status).toBe(409);
        expect(response.body.error.code).toBe("RETURN_NOT_AVAILABLE");
      }
      await setStatus(number, "completed");
      await Order.updateOne({ number }, { paymentStatus: "refunded" });
      expect((await sendReturn(number)).status).toBe(409); // its money already went back
      expect(await ReturnRequest.countDocuments()).toBe(0);
    });

    it("needs a login, and only for the shopper's own order", async () => {
      const number = await delivered("shopper@example.com");
      expect((await ctx.api.post(`/api/account/orders/${number}/return`).field("name", "x")).status).toBe(401);
      expect((await sendReturn(number, form, undefined, "other@example.com")).status).toBe(404);
      for (const missing of ["99999", "abc", "1.5"]) expect((await sendReturn(missing)).status).toBe(404);
      expect(await ReturnRequest.countDocuments()).toBe(0);
    });
  });

  describe("the admin's Returns screen", () => {
    async function two() {
      const first = await delivered("a@example.com");
      const second = await delivered("b@example.com");
      await sendReturn(first, { ...form, name: "Asha Nair", message: "Cracked cap." }, { data: pdf, name: "invoice.pdf", type: "application/pdf" }, "a@example.com");
      await sendReturn(second, { ...form, name: "Meera Das", email: "meera@example.com", orderReference: "", message: "Wrong size sent." }, undefined, "b@example.com");
      return { first, second };
    }
    const list = (query = "") => ctx.api.get(`/api/admin/returns${query}`).set(admin);

    it("needs an admin", async () => {
      expect((await ctx.api.get("/api/admin/returns")).status).toBe(401);
      expect((await ctx.api.get("/api/admin/returns").set(await customerHeader(ctx))).status).toBe(401);
    });

    it("lists the requests, newest first, with the counts for the tabs", async () => {
      const { first, second } = await two();
      const response = await list().expect(200);
      expect(response.body.items.map((item: { name: string }) => item.name)).toEqual(["Meera Das", "Asha Nair"]);
      expect(response.body.counts).toEqual({ all: 2, new: 2, handled: 0, unseen: 2 });
      expect(response.body.items[1]).toMatchObject({ order: first, email: "asha@example.com", message: "Cracked cap.", isHandled: false });
      expect(response.body.items[1].attachment).toEqual({ filename: "invoice.pdf", contentType: "application/pdf", size: pdf.length });
      expect(response.body.items[0]).toMatchObject({ order: second, attachment: null });
    });

    it("never puts a file's bytes in the list", async () => {
      await two();
      const text = JSON.stringify((await list().expect(200)).body);
      expect(text).not.toContain("%PDF");
      expect(text).not.toContain('"data"');
    });

    it("filters by status and finds requests by name, email, words, or order number", async () => {
      const { first } = await two();
      const id = (await list().expect(200)).body.items.find((item: { name: string }) => item.name === "Asha Nair").id as string;
      await ctx.api.patch(`/api/admin/returns/${id}`).set(admin).send({ isHandled: true }).expect(200);

      expect((await list("?status=new")).body.items.map((item: { name: string }) => item.name)).toEqual(["Meera Das"]);
      expect((await list("?status=handled")).body.items.map((item: { name: string }) => item.name)).toEqual(["Asha Nair"]);
      expect((await list("?search=meera")).body.total).toBe(1);
      expect((await list("?search=wrong%20size")).body.total).toBe(1);
      expect((await list(`?search=${first}`)).body.items[0].name).toBe("Asha Nair");
      expect((await list(`?search=%23${first}`)).body.items[0].name).toBe("Asha Nair");
      expect((await list("?search=nobody")).body.total).toBe(0);
    });

    it("marks one as handled and back, and deletes one", async () => {
      await two();
      const [newest] = (await list().expect(200)).body.items as { id: string }[];
      const handled = await ctx.api.patch(`/api/admin/returns/${newest.id}`).set(admin).send({ isHandled: true }).expect(200);
      expect(handled.body.item.isHandled).toBe(true);
      expect((await list()).body.counts).toEqual({ all: 2, new: 1, handled: 1, unseen: 1 }); // the one marked handled counts as seen
      await ctx.api.patch(`/api/admin/returns/${newest.id}`).set(admin).send({ isHandled: false }).expect(200);

      await ctx.api.delete(`/api/admin/returns/${newest.id}`).set(admin).expect(204);
      expect((await list()).body.counts.all).toBe(1);
      await ctx.api.delete(`/api/admin/returns/${newest.id}`).set(admin).expect(404);
      await ctx.api.patch("/api/admin/returns/not-an-id").set(admin).send({ isHandled: true }).expect(404);
    });

    it("does several at once", async () => {
      await two();
      const ids = ((await list()).body.items as { id: string }[]).map((item) => item.id);
      expect((await ctx.api.post("/api/admin/returns/bulk").set(admin).send({ ids, action: "handled" })).body.updated).toBe(2);
      expect((await list()).body.counts).toEqual({ all: 2, new: 0, handled: 2, unseen: 0 });
      await ctx.api.post("/api/admin/returns/bulk").set(admin).send({ ids, action: "unhandled" }).expect(200);
      expect((await list()).body.counts.new).toBe(2);
      await ctx.api.post("/api/admin/returns/bulk").set(admin).send({ ids, action: "delete" }).expect(200);
      expect((await list()).body.counts.all).toBe(0);
      await ctx.api.post("/api/admin/returns/bulk").set(admin).send({ ids: [], action: "delete" }).expect(400);
    });

    // The red bell in the admin's top bar is the number of requests nobody has looked at yet.
    describe("the red bell (unseen requests)", () => {
      it("counts every new request as unseen, and the rows say so", async () => {
        await two();
        const response = await list().expect(200);
        expect(response.body.counts.unseen).toBe(2);
        expect(response.body.items.every((item: { isSeen: boolean }) => item.isSeen === false)).toBe(true);
      });

      it("goes away once the screen reports the requests it showed, and only for those", async () => {
        await two();
        const [newest, older] = (await list().expect(200)).body.items as { id: string }[];
        const first = await ctx.api.post("/api/admin/returns/seen").set(admin).send({ ids: [newest.id] }).expect(200);
        expect(first.body.updated).toBe(1);
        const after = await list().expect(200);
        expect(after.body.counts.unseen).toBe(1);
        expect(after.body.items.map((item: { isSeen: boolean }) => item.isSeen)).toEqual([true, false]);

        await ctx.api.post("/api/admin/returns/seen").set(admin).send({ ids: [older.id, newest.id] }).expect(200);
        expect((await list()).body.counts.unseen).toBe(0);
        // saying it again changes nothing
        expect((await ctx.api.post("/api/admin/returns/seen").set(admin).send({ ids: [older.id, newest.id] })).body.updated).toBe(0);
      });

      it("stays gone: a seen request is still new until it is handled", async () => {
        await two();
        const ids = ((await list()).body.items as { id: string }[]).map((item) => item.id);
        await ctx.api.post("/api/admin/returns/seen").set(admin).send({ ids }).expect(200);
        expect((await list()).body.counts).toEqual({ all: 2, new: 2, handled: 0, unseen: 0 });
      });

      it("a new request after that brings it back", async () => {
        await two();
        const ids = ((await list()).body.items as { id: string }[]).map((item) => item.id);
        await ctx.api.post("/api/admin/returns/seen").set(admin).send({ ids }).expect(200);
        const third = await delivered("c@example.com");
        await sendReturn(third, form, undefined, "c@example.com");
        expect((await list()).body.counts.unseen).toBe(1);
      });

      it("handling a request counts as having seen it, one at a time or in bulk", async () => {
        await two();
        const ids = ((await list()).body.items as { id: string }[]).map((item) => item.id);
        await ctx.api.patch(`/api/admin/returns/${ids[0]}`).set(admin).send({ isHandled: true }).expect(200);
        expect((await list()).body.counts.unseen).toBe(1);
        await ctx.api.post("/api/admin/returns/bulk").set(admin).send({ ids, action: "handled" }).expect(200);
        expect((await list()).body.counts.unseen).toBe(0);
        // going back to "new" does not make it unseen again
        await ctx.api.post("/api/admin/returns/bulk").set(admin).send({ ids, action: "unhandled" }).expect(200);
        expect((await list()).body.counts.unseen).toBe(0);
      });

      it("counts requests saved before this existed as unseen", async () => {
        await ReturnRequest.collection.insertOne({ order: 1, name: "Old", email: "old@example.com", message: "An old request", isHandled: false });
        const response = await list().expect(200);
        expect(response.body.counts.unseen).toBe(1);
        expect(response.body.items[0].isSeen).toBe(false);
      });

      it("needs an admin and real ids", async () => {
        expect((await ctx.api.post("/api/admin/returns/seen").send({ ids: ["5f0c0c0c0c0c0c0c0c0c0c0c"] })).status).toBe(401);
        expect((await ctx.api.post("/api/admin/returns/seen").set(admin).send({ ids: [] })).status).toBe(400);
        expect((await ctx.api.post("/api/admin/returns/seen").set(admin).send({ ids: ["nope"] })).status).toBe(400);
      });
    });

    it("opens the attached file exactly as it was sent", async () => {
      await two();
      const items = (await list()).body.items as { id: string; attachment: unknown }[];
      const withFile = items.find((item) => item.attachment)!;
      const response = await ctx.api
        .get(`/api/admin/returns/${withFile.id}/file`)
        .set(admin)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => done(null, Buffer.concat(chunks)));
        });
      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toBe("application/pdf");
      expect(response.headers["content-disposition"]).toMatch(/^inline; filename="return-\d+\.pdf"$/);
      expect(response.headers["cache-control"]).toContain("no-store");
      expect((response.body as Buffer).equals(pdf)).toBe(true);
    });

    it("says so when there is no file, and keeps the file behind the admin login", async () => {
      await two();
      const items = (await list()).body.items as { id: string; attachment: unknown }[];
      const without = items.find((item) => !item.attachment)!;
      const withFile = items.find((item) => item.attachment)!;
      expect((await ctx.api.get(`/api/admin/returns/${without.id}/file`).set(admin)).status).toBe(404);
      expect((await ctx.api.get(`/api/admin/returns/${withFile.id}/file`)).status).toBe(401);
      expect((await ctx.api.get("/api/admin/returns/not-an-id/file").set(admin)).status).toBe(404);
    });
  });
});
