import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Customer } from "../src/models/Customer.js";
import { Setting } from "../src/models/Setting.js";
import type { NewOrderEmailSettings } from "../src/services/newOrderEmail.js";
import { renderResetPasswordEmail } from "../src/services/resetPasswordEmail.js";
import { sampleCustomer } from "../src/services/welcomeEmail.js";
import { adminHeader, customerHeader, fakeMailer, startTestApp } from "./helpers.js";

// "Forgot your password?": the email itself, its admin screen, asking for a link, using it, and what it does to old logins.

const settings: NewOrderEmailSettings = { enabled: true, recipients: "", subject: "", heading: "", additionalContent: "", format: "html" };
const context = { siteName: "Bhumi Blend Organics" };
const link = "https://shop.example/my-account/reset-password?token=abc123_-XYZ";

describe("the reset-password email itself", () => {
  it("uses the shop's wording, line by line", () => {
    const { subject, html, text } = renderResetPasswordEmail({ ...sampleCustomer(), email: "john@example.com" }, link, settings, context);
    expect(subject).toBe("Password Reset Request for Bhumi Blend Organics");
    // the apostrophe is escaped in the HTML, plain in the text version
    for (const line of [
      "Password Reset Request",
      "Hi John,",
      "Someone has requested a new password for the following account on Bhumi Blend Organics:",
      "Username: <strong>john@example.com</strong>",
      "If you didn&#39;t make this request, just ignore this email. If you&#39;d like to proceed:",
      "Click here to reset your password",
      "Thanks for reading.",
    ]) {
      expect(html).toContain(line);
    }
    for (const line of [
      "Password Reset Request",
      "Hi John,",
      "Someone has requested a new password for the following account on Bhumi Blend Organics:",
      "Username: john@example.com",
      "If you didn't make this request, just ignore this email. If you'd like to proceed:",
      "Click here to reset your password:",
      "Thanks for reading.",
    ]) {
      expect(text).toContain(line);
    }
  });

  it("puts the link behind the words in the HTML and in full in the text version, and says how long it works", () => {
    const { html, text } = renderResetPasswordEmail(sampleCustomer(), link, settings, context);
    expect(html).toContain(`href="${link}"`);
    expect(text).toContain(`Click here to reset your password:\n${link}`);
    for (const body of [html, text]) expect(body).toContain("This link works for 1 hour and can only be used once.");
  });

  it("is not about an order", () => {
    const { html, text } = renderResetPasswordEmail(sampleCustomer(), link, settings, context);
    for (const body of [html, text]) {
      expect(body).not.toMatch(/\borders?\b/i); // ("border" in the styling doesn't count)
    }
  });

  it("carries the logo inside the email", () => {
    const message = renderResetPasswordEmail(sampleCustomer(), link, settings, context);
    expect(message.html).toContain('src="cid:bb-logo"');
    expect(message.attachments).toEqual([expect.objectContaining({ filename: "bb_logo_.png", cid: "bb-logo", contentType: "image/png" })]);
  });

  it("uses a custom subject, heading and extra text with the placeholders filled", () => {
    const message = renderResetPasswordEmail(
      sampleCustomer(),
      link,
      { ...settings, subject: "{customer_name}, reset your {site_title} password", heading: "New password for {customer_name}", additionalContent: "Need help? Write to {site_title}." },
      context,
    );
    expect(message.subject).toBe("John Doe, reset your Bhumi Blend Organics password");
    expect(message.html).toContain("New password for John Doe");
    expect(message.html).toContain("Need help? Write to Bhumi Blend Organics.");
  });

  it("never lets a name become HTML, or a header, and keeps a strange link inside its attribute", () => {
    const evil = `<script>alert(1)</script>"><img src=x onerror=alert(2)>`;
    const message = renderResetPasswordEmail({ email: "a@example.com", firstName: evil, lastName: "Doe" }, `https://shop.example/x?token="><script>alert(3)</script>`, { ...settings, subject: "Hi {customer_name}" }, context);
    expect(message.html).not.toContain("<script>");
    expect(message.html).not.toContain("<img src=x");
    expect(message.html).toContain("&lt;script&gt;");

    const injected = renderResetPasswordEmail({ email: "a@example.com", firstName: "Asha\r\nBcc: evil@example.com", lastName: "Nair" }, link, { ...settings, subject: "For {customer_name}" }, context);
    expect(injected.subject).not.toMatch(/[\r\n]/);
  });
});

// ---- the admin screen -----------------------------------------------------------

describe("Settings → Emails (admin): Reset password", () => {
  const mail = fakeMailer();
  let ctx: Awaited<ReturnType<typeof startTestApp>>;
  let auth: { Authorization: string };
  beforeAll(async () => {
    ctx = await startTestApp({ mailer: mail.mailer, env: { STOREFRONT_URL: "https://shop.example" } });
    auth = await adminHeader(ctx.api);
  });
  afterAll(() => ctx.stop());
  beforeEach(async () => {
    await Setting.deleteMany({});
    mail.outbox.length = 0;
  });

  it("is on the screen as an email that can't be switched off, and the others still can", async () => {
    const { body } = await ctx.api.get("/api/admin/emails/reset-password").set(auth).expect(200);
    expect(body).toMatchObject({ key: "reset-password", title: "Reset password", recipientsEditable: false, canDisable: false, sample: "a sample customer" });
    expect(body.settings).toEqual({ enabled: true, recipients: "", subject: "", heading: "", additionalContent: "", format: "html" });
    expect(body.defaults).toEqual({ recipients: "", subject: "Password Reset Request for {site_title}", heading: "Password Reset Request" });
    expect(body.placeholders).toEqual(["{site_title}", "{customer_name}"]);
    for (const other of ["new-order", "order-received", "failed-order", "welcome"]) {
      expect((await ctx.api.get(`/api/admin/emails/${other}`).set(auth)).body.canDisable).toBe(true);
    }
  });

  it("saves its wording, and stays on whatever is sent for 'enabled'", async () => {
    const saved = await ctx.api.put("/api/admin/emails/reset-password").set(auth).send({ enabled: false, subject: "Reset it", heading: "Reset heading", additionalContent: "Bye", format: "plain" }).expect(200);
    expect(saved.body.settings).toEqual({ enabled: true, recipients: "", subject: "Reset it", heading: "Reset heading", additionalContent: "Bye", format: "plain" });
    const stored = await Setting.findById("general").lean();
    expect(stored?.resetPasswordEmail).toMatchObject({ subject: "Reset it", heading: "Reset heading", format: "plain" });
    expect(stored?.resetPasswordEmail).not.toHaveProperty("enabled");
  });

  it("refuses a bad format and needs an admin", async () => {
    const ok = { subject: "", heading: "", additionalContent: "", format: "html" };
    expect((await ctx.api.put("/api/admin/emails/reset-password").set(auth).send({ ...ok, format: "pdf" })).status).toBe(400);
    expect((await ctx.api.put("/api/admin/emails/reset-password").send(ok)).status).toBe(401);
    expect((await ctx.api.put("/api/admin/emails/reset-password").set(await customerHeader(ctx)).send(ok)).status).toBe(401);
  });

  it("previews the email with what is typed, without saving it, with a link that goes nowhere real", async () => {
    const preview = await ctx.api.post("/api/admin/emails/reset-password/preview").set(auth).send({ heading: "Fresh heading", additionalContent: "A little extra" }).expect(200);
    expect(preview.body.subject).toBe("Password Reset Request for Bhumi Blend Organics");
    expect(preview.body.html).toContain("Fresh heading");
    expect(preview.body.html).toContain("Hi John,");
    expect(preview.body.html).toContain("Click here to reset your password");
    expect(preview.body.html).toContain("https://shop.example/my-account/reset-password?token=sample-token-for-the-preview");
    expect(preview.body.html).toContain("A little extra");
    expect(preview.body.html).toContain('src="data:image/png;base64,'); // the logo, in the page for the browser
    expect((await ctx.api.get("/api/admin/emails/reset-password").set(auth)).body.settings.heading).toBe("");
  });

  it("sends a test copy to one address, marked as a test", async () => {
    await ctx.api.post("/api/admin/emails/reset-password/test").set(auth).send({ to: "me@example.com", heading: "Test heading" }).expect(200);
    expect(mail.outbox).toHaveLength(1);
    expect(mail.outbox[0]).toMatchObject({ to: "me@example.com", subject: "[TEST] Password Reset Request for Bhumi Blend Organics" });
    expect(mail.outbox[0]!.html).toContain("Test heading");
    expect(mail.outbox[0]!.attachments).toEqual([expect.objectContaining({ cid: "bb-logo" })]);
  });
});

// ---- asking for a link, and using it -----------------------------------------------

const OLD = "old-password-1";
const NEW = "brand-new-password-2";
const sha256 = (text: string) => crypto.createHash("sha256").update(text).digest("hex");

describe("Forgot password: the whole way through", () => {
  const mail = fakeMailer();
  let ctx: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => {
    ctx = await startTestApp({ mailer: mail.mailer, env: { STOREFRONT_URL: "https://shop.example/" } });
  });
  afterAll(() => ctx.stop());
  beforeEach(async () => {
    await Customer.deleteMany({});
    await Setting.deleteMany({});
    mail.outbox.length = 0;
  });

  async function shopper(email = "asha@example.com", extra: Record<string, unknown> = {}) {
    return Customer.create({ email, firstName: "Asha", lastName: "Nair", passwordHash: await bcrypt.hash(OLD, 4), ...extra });
  }
  const forgot = (email: string) => ctx.api.post("/api/account/forgot-password").send({ email });
  const reset = (token: string, password = NEW) => ctx.api.post("/api/account/reset-password").send({ token, password });
  const login = (email: string, password: string) => ctx.api.post("/api/account/login").send({ email, password });
  /** The email goes out just after the answer, so wait for it. */
  const arrives = (count = 1) => vi.waitFor(() => expect(mail.outbox.length).toBeGreaterThanOrEqual(count));
  /** The token inside the emailed link. */
  const tokenIn = (message: { text: string }) => new URL(message.text.match(/https?:\/\/\S+/)![0]).searchParams.get("token")!;
  const nothingSent = async () => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(mail.outbox).toHaveLength(0);
  };

  describe("asking for the link", () => {
    it("emails an account's owner a link to the shop's own address", async () => {
      await shopper();
      const answer = await forgot("asha@example.com").expect(200);
      expect(answer.body).toEqual({ status: "reset_link_sent_if_account_exists", delivery: "email" });
      await arrives();

      expect(mail.outbox).toHaveLength(1);
      expect(mail.outbox[0]).toMatchObject({ to: "asha@example.com", subject: "Password Reset Request for Bhumi Blend Organics" });
      expect(mail.outbox[0]!.html).toContain("Hi Asha,");
      expect(mail.outbox[0]!.html).toContain("Username: <strong>asha@example.com</strong>");
      expect(mail.outbox[0]!.attachments).toEqual([expect.objectContaining({ cid: "bb-logo" })]);
      expect(mail.outbox[0]!.text).toMatch(/https:\/\/shop\.example\/my-account\/reset-password\?token=[\w-]{43}\b/); // 256 random bits
    });

    it("gives exactly the same answer for an address that has no account, and sends nothing", async () => {
      await shopper();
      const known = await forgot("asha@example.com").expect(200);
      const unknown = await forgot("nobody@example.com").expect(200);
      expect(unknown.body).toEqual(known.body);
      await arrives();
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(mail.outbox.map((message) => message.to)).toEqual(["asha@example.com"]);
    });

    it("takes the address in any letter case", async () => {
      await shopper();
      await forgot("  ASHA@Example.COM ").expect(200);
      await arrives();
      expect(mail.outbox[0]!.to).toBe("asha@example.com");
    });

    it("refuses something that isn't an email address", async () => {
      expect((await forgot("not-an-email")).status).toBe(400);
      expect((await ctx.api.post("/api/account/forgot-password").send({})).status).toBe(400);
    });

    it("builds the link from the shop's settings, not from the request's address or headers", async () => {
      await shopper();
      await forgot("asha@example.com").set("Host", "evil.example").set("Origin", "https://evil.example").set("X-Forwarded-Host", "evil.example").expect(200);
      await arrives();
      expect(mail.outbox[0]!.text).toContain("https://shop.example/my-account/reset-password?token=");
      expect(mail.outbox[0]!.text).not.toContain("evil.example");
      expect(mail.outbox[0]!.html).not.toContain("evil.example");
    });

    it("keeps only a hash of the token, never the token", async () => {
      await shopper();
      await forgot("asha@example.com").expect(200);
      await arrives();
      const token = tokenIn(mail.outbox[0]!);
      const stored = await Customer.findOne({ email: "asha@example.com" }).select("+passwordResetHash").lean();
      expect(stored?.passwordResetHash).toBe(sha256(token));
      expect(JSON.stringify(stored)).not.toContain(token);
      expect(stored!.passwordResetExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
      expect(stored!.passwordResetExpiresAt!.getTime()).toBeLessThanOrEqual(Date.now() + 60 * 60_000);
    });

    it("sends nothing for a switched-off account", async () => {
      await shopper("asha@example.com", { isActive: false });
      await forgot("asha@example.com").expect(200);
      await nothingSent();
    });

    it("sends one link a minute per account, so nobody can flood an inbox; asking again later replaces the link", async () => {
      await shopper();
      await forgot("asha@example.com").expect(200);
      await arrives();
      const first = tokenIn(mail.outbox[0]!);

      await forgot("asha@example.com").expect(200); // straight away: answered the same, nothing sent
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(mail.outbox).toHaveLength(1);
      expect((await reset(first)).status).toBe(200); // the first link is still the live one
    });

    it("a new link makes the earlier one useless", async () => {
      await shopper();
      await forgot("asha@example.com").expect(200);
      await arrives();
      const first = tokenIn(mail.outbox[0]!);

      await Customer.updateOne({ email: "asha@example.com" }, { $set: { passwordResetSentAt: new Date(Date.now() - 2 * 60_000) } }); // a minute has passed
      await forgot("asha@example.com").expect(200);
      await arrives(2);
      const second = tokenIn(mail.outbox[1]!);
      expect(second).not.toBe(first);

      expect((await reset(first)).body.error.code).toBe("RESET_INVALID");
      expect((await reset(second)).status).toBe(200);
    });

    it("answers the shopper the same even when the email can't be sent (and says nothing about it)", async () => {
      await shopper();
      mail.failNext();
      await forgot("asha@example.com").expect(200);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(mail.outbox).toHaveLength(0);
    });
  });

  describe("choosing the new password", () => {
    async function linkFor(email = "asha@example.com") {
      await forgot(email).expect(200);
      await arrives();
      return tokenIn(mail.outbox.at(-1)!);
    }

    it("changes the password: the new one logs in and the old one doesn't; the answer does not log anyone in", async () => {
      await shopper();
      const token = await linkFor();
      const done = await reset(token).expect(200);
      expect(done.body).toEqual({ status: "password_changed" });

      expect((await login("asha@example.com", NEW)).status).toBe(200);
      const wrong = await login("asha@example.com", OLD);
      expect(wrong.status).toBe(401);
      expect(wrong.body.error.code).toBe("INVALID_CREDENTIALS");
    });

    it("uses the link up: it works once", async () => {
      await shopper();
      const token = await linkFor();
      await reset(token).expect(200);
      const again = await reset(token, "yet-another-password-3");
      expect(again.status).toBe(400);
      expect(again.body.error.code).toBe("RESET_INVALID");
      expect((await login("asha@example.com", NEW)).status).toBe(200); // still the first new password
      const stored = await Customer.findOne({ email: "asha@example.com" }).select("+passwordResetHash").lean();
      expect(stored?.passwordResetHash).toBeUndefined();
      expect(stored?.passwordResetExpiresAt).toBeUndefined();
    });

    it("only one of two simultaneous uses of a link wins", async () => {
      await shopper();
      const token = await linkFor();
      const results = await Promise.all([reset(token, "first-password-aaa"), reset(token, "second-password-bbb")]);
      expect(results.map((result) => result.status).sort()).toEqual([200, 400]);
    });

    it("refuses a made-up token, an incomplete one and an expired one, changing nothing", async () => {
      await shopper();
      const token = await linkFor();

      const made = await reset(crypto.randomBytes(32).toString("base64url"));
      expect(made.status).toBe(400);
      expect(made.body.error.code).toBe("RESET_INVALID");
      expect((await reset("short")).status).toBe(400);

      await Customer.updateOne({ email: "asha@example.com" }, { $set: { passwordResetExpiresAt: new Date(Date.now() - 1000) } });
      const expired = await reset(token);
      expect(expired.status).toBe(400);
      expect(expired.body.error.code).toBe("RESET_INVALID");
      expect((await login("asha@example.com", OLD)).status).toBe(200); // the old password is untouched
    });

    it("refuses a weak new password but keeps the link alive for another try", async () => {
      await shopper();
      const token = await linkFor();
      const weak = await reset(token, "short");
      expect(weak.status).toBe(400);
      expect(weak.body.error.details).toEqual([expect.objectContaining({ path: "password" })]);
      expect((await reset(token, "x".repeat(73))).status).toBe(400);
      expect((await reset(token)).status).toBe(200);
    });

    it("changes only the account the link was sent to", async () => {
      await shopper("asha@example.com");
      await shopper("ravi@example.com");
      const token = await linkFor("asha@example.com");
      await reset(token).expect(200);
      expect((await login("asha@example.com", NEW)).status).toBe(200);
      expect((await login("ravi@example.com", OLD)).status).toBe(200);
      expect((await login("ravi@example.com", NEW)).status).toBe(401);
    });

    it("does not work for an account that was switched off after the link was sent", async () => {
      await shopper();
      const token = await linkFor();
      await Customer.updateOne({ email: "asha@example.com" }, { $set: { isActive: false } });
      expect((await reset(token)).status).toBe(400);
    });
  });

  describe("logins from before the reset", () => {
    const tokenFor = (id: unknown, issuedSecondsAgo: number) =>
      jwt.sign({ role: "customer", iat: Math.floor(Date.now() / 1000) - issuedSecondsAgo }, ctx.env.JWT_SECRET, { subject: String(id), expiresIn: "30d" });
    const me = (token: string) => ctx.api.get("/api/account/me").set("Authorization", `Bearer ${token}`);

    it("stop working once the password is reset; a new login works at once", async () => {
      const asha = await shopper();
      const old = tokenFor(asha._id, 120); // logged in two minutes ago, on some other device
      expect((await me(old)).status).toBe(200);

      await forgot("asha@example.com").expect(200);
      await arrives();
      await reset(tokenIn(mail.outbox[0]!)).expect(200);

      const expired = await me(old);
      expect(expired.status).toBe(401);
      expect(expired.body.error.code).toBe("TOKEN_INVALID");

      const fresh = (await login("asha@example.com", NEW)).body.token as string;
      expect((await me(fresh)).status).toBe(200); // the very second the password changed
    });

    it("are not affected by asking for a link, only by using it", async () => {
      const asha = await shopper();
      const old = tokenFor(asha._id, 120);
      await forgot("asha@example.com").expect(200);
      await arrives();
      expect((await me(old)).status).toBe(200);
    });

    it("are not affected for an account that never reset its password", async () => {
      const asha = await shopper();
      expect((await me(tokenFor(asha._id, 100_000))).status).toBe(200);
    });

    it("never show the reset details in the account's own data", async () => {
      const asha = await shopper();
      await forgot("asha@example.com").expect(200);
      await arrives();
      const body = (await me(tokenFor(asha._id, 0))).body;
      expect(JSON.stringify(body)).not.toMatch(/passwordReset|passwordChanged|passwordHash/);
    });
  });
});

describe("Forgot password: where the link points without STOREFRONT_URL", () => {
  it("falls back to the first allowed shop origin", async () => {
    const mail = fakeMailer();
    const ctx = await startTestApp({ mailer: mail.mailer, env: { CLIENT_ORIGINS: "https://first.example, https://second.example" } });
    try {
      await Customer.create({ email: "asha@example.com", firstName: "Asha", lastName: "Nair", passwordHash: await bcrypt.hash(OLD, 4) });
      await ctx.api.post("/api/account/forgot-password").send({ email: "asha@example.com" }).expect(200);
      await vi.waitFor(() => expect(mail.outbox).toHaveLength(1));
      expect(mail.outbox[0]!.text).toContain("https://first.example/my-account/reset-password?token=");
    } finally {
      await ctx.stop();
    }
  });
});
