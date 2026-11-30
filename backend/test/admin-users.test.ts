import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AdminUser } from "../src/models/AdminUser.js";
import { adminHeader, customerHeader, startTestApp } from "./helpers.js";

// The admin's "Users" screen: the people who can log in to the admin panel.

describe("Users (admin)", () => {
  let ctx: Awaited<ReturnType<typeof startTestApp>>;
  let auth: { Authorization: string };
  let bossId: string;

  beforeAll(async () => {
    ctx = await startTestApp({ seed: false });
    auth = await adminHeader(ctx.api);
    bossId = (await ctx.api.get("/api/admin/auth/me").set(auth)).body.admin.id;
  });
  afterAll(() => ctx.stop());
  beforeEach(async () => {
    await AdminUser.deleteMany({ _id: { $ne: bossId } }); // the account the tests log in with stays
  });

  const RAVI = { name: "Ravi Kumar", email: "ravi@example.com", password: "ravi-password-123" };
  const add = (body: Record<string, unknown> = {}) => ctx.api.post("/api/admin/users").set(auth).send({ ...RAVI, ...body });
  const login = (email: string, password: string) => ctx.api.post("/api/admin/auth/login").send({ email, password });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const whoami = (token: string) => ctx.api.get("/api/admin/auth/me").set(bearer(token));
  /** Someone logged in with their own login, to act as that person. */
  async function actAs(user: { email: string; password: string }) {
    const body = (await login(user.email, user.password).expect(200)).body as { token: string; admin: { id: string } };
    return { token: body.token, id: body.admin.id, header: bearer(body.token) };
  }
  /** A login from two minutes ago (what someone already signed in on another device holds). */
  const oldLogin = (id: string) => jwt.sign({ role: "admin", iat: Math.floor(Date.now() / 1000) - 120 }, ctx.env.JWT_SECRET, { subject: id, expiresIn: "12h" });

  describe("who can use it", () => {
    it("needs an admin login", async () => {
      const customer = await customerHeader(ctx);
      for (const headers of [{}, customer]) {
        expect((await ctx.api.get("/api/admin/users").set(headers)).status).toBe(401);
        expect((await ctx.api.post("/api/admin/users").set(headers).send(RAVI)).status).toBe(401);
        expect((await ctx.api.patch(`/api/admin/users/${bossId}`).set(headers).send({ name: "X" })).status).toBe(401);
        expect((await ctx.api.delete(`/api/admin/users/${bossId}`).set(headers)).status).toBe(401);
      }
      expect(await AdminUser.countDocuments()).toBe(1);
    });
  });

  describe("the list", () => {
    it("shows who can log in, oldest first, marking you, and never a password", async () => {
      await add().expect(201);
      const { body } = await ctx.api.get("/api/admin/users").set(auth).expect(200);
      expect(body.total).toBe(2);
      expect(body.items.map((user: { email: string }) => user.email)).toEqual(["boss@example.com", "ravi@example.com"]);
      expect(body.items[0]).toMatchObject({ id: bossId, name: "Boss", role: "admin", isActive: true, isYou: true });
      expect(body.items[1]).toMatchObject({ name: "Ravi Kumar", isActive: true, isYou: false });
      expect(body.items[0].lastLoginAt).toBeDefined();
      expect(JSON.stringify(body)).not.toMatch(/passwordHash|passwordChangedAt|\$2[aby]\$/);
    });
  });

  describe("adding a user", () => {
    it("creates someone who can log in at once with the email and password that were set", async () => {
      const created = await add().expect(201);
      expect(created.body.user).toMatchObject({ name: "Ravi Kumar", email: "ravi@example.com", role: "admin", isActive: true, isYou: false });
      expect(JSON.stringify(created.body)).not.toMatch(/passwordHash|\$2[aby]\$/);

      const entered = await login("ravi@example.com", "ravi-password-123").expect(200);
      expect(entered.body.admin).toMatchObject({ name: "Ravi Kumar", email: "ravi@example.com" });
      expect((await whoami(entered.body.token)).status).toBe(200);
      expect((await login("ravi@example.com", "not-the-password")).status).toBe(401);
    });

    it("stores only a hash of the password", async () => {
      await add().expect(201);
      const stored = await AdminUser.findOne({ email: "ravi@example.com" }).select("+passwordHash").lean();
      expect(stored?.passwordHash).toMatch(/^\$2[aby]\$/);
      expect(stored?.passwordHash).not.toContain("ravi-password-123");
      expect(await bcrypt.compare("ravi-password-123", stored!.passwordHash)).toBe(true);
    });

    it("tidies the email: trimmed and in lower case, so it matches however it is typed at login", async () => {
      await add({ email: "  Ravi@Example.COM " }).expect(201);
      expect((await ctx.api.get("/api/admin/users").set(auth)).body.items[1].email).toBe("ravi@example.com");
      expect((await login("RAVI@example.com", RAVI.password)).status).toBe(200);
    });

    it("lets the new user manage the panel too (there are no roles yet)", async () => {
      await add().expect(201);
      const ravi = await actAs(RAVI);
      expect((await ctx.api.get("/api/admin/users").set(ravi.header)).body.total).toBe(2);
    });

    it("refuses a missing name, a bad email and a weak password, creating nobody", async () => {
      const name = await add({ name: "   " });
      expect(name.status).toBe(400);
      expect(name.body.error.details).toEqual([expect.objectContaining({ path: "name" })]);

      const mail = await add({ email: "not-an-email" });
      expect(mail.status).toBe(400);
      expect(mail.body.error.details).toEqual([expect.objectContaining({ path: "email" })]);

      for (const password of ["a".repeat(9), "", "x".repeat(73)]) {
        const weak = await add({ password });
        expect(weak.status).toBe(400);
        expect(weak.body.error.details).toEqual([expect.objectContaining({ path: "password" })]);
      }
      expect((await ctx.api.post("/api/admin/users").set(auth).send({})).status).toBe(400);
      expect(await AdminUser.countDocuments()).toBe(1);
    });

    it("accepts a password of exactly the shortest and longest allowed lengths", async () => {
      await add({ email: "min@example.com", password: "a".repeat(10) }).expect(201);
      await add({ email: "max@example.com", password: "b".repeat(72) }).expect(201);
    });

    it("refuses an email that already belongs to a user, in any letter case", async () => {
      await add().expect(201);
      const again = await add({ email: "RAVI@example.com", name: "Someone Else" });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe("EMAIL_TAKEN");
      expect(again.body.error.details).toEqual([expect.objectContaining({ path: "email" })]);
      expect((await add({ email: "boss@example.com" })).status).toBe(409);
      expect(await AdminUser.countDocuments()).toBe(2);
    });
  });

  describe("changing a user", () => {
    it("changes the name and the email; they log in with the new email from then on", async () => {
      const { id } = (await add().expect(201)).body.user;
      const done = await ctx.api.patch(`/api/admin/users/${id}`).set(auth).send({ name: "Ravi K", email: " New.Ravi@Example.com " }).expect(200);
      expect(done.body.user).toMatchObject({ name: "Ravi K", email: "new.ravi@example.com" });
      expect(done.body).not.toHaveProperty("token"); // that is for changing your own password
      expect((await login("new.ravi@example.com", RAVI.password)).status).toBe(200);
      expect((await login("ravi@example.com", RAVI.password)).status).toBe(401);
    });

    it("keeps the same email without complaint, but not another user's", async () => {
      const { id } = (await add().expect(201)).body.user;
      await ctx.api.patch(`/api/admin/users/${id}`).set(auth).send({ email: "ravi@example.com", name: "Ravi Again" }).expect(200);
      const taken = await ctx.api.patch(`/api/admin/users/${id}`).set(auth).send({ email: "boss@example.com" });
      expect(taken.status).toBe(409);
      expect(taken.body.error.code).toBe("EMAIL_TAKEN");
      expect((await AdminUser.findById(id))?.email).toBe("ravi@example.com");
    });

    it("answers 404 for a user that doesn't exist, and 400 for nothing to change or a bad value", async () => {
      const { id } = (await add().expect(201)).body.user;
      expect((await ctx.api.patch("/api/admin/users/64b000000000000000000000").set(auth).send({ name: "X" })).status).toBe(404);
      expect((await ctx.api.patch("/api/admin/users/not-an-id").set(auth).send({ name: "X" })).status).toBe(404);
      expect((await ctx.api.patch(`/api/admin/users/${id}`).set(auth).send({})).status).toBe(400);
      expect((await ctx.api.patch(`/api/admin/users/${id}`).set(auth).send({ name: "" })).status).toBe(400);
      expect((await ctx.api.patch(`/api/admin/users/${id}`).set(auth).send({ password: "short" })).status).toBe(400);
      expect((await ctx.api.patch(`/api/admin/users/${id}`).set(auth).send({ isActive: "yes" })).status).toBe(400);
      expect((await login(RAVI.email, RAVI.password)).status).toBe(200); // untouched
    });
  });

  describe("switching a user off and on", () => {
    it("stops them logging in, and ends the login they already have, at once; switching back on lets them in again", async () => {
      const { id } = (await add().expect(201)).body.user;
      const ravi = await actAs(RAVI);
      expect((await whoami(ravi.token)).status).toBe(200);

      const off = await ctx.api.patch(`/api/admin/users/${id}`).set(auth).send({ isActive: false }).expect(200);
      expect(off.body.user.isActive).toBe(false);
      const blocked = await login(RAVI.email, RAVI.password);
      expect(blocked.status).toBe(401);
      expect(blocked.body.error.code).toBe("INVALID_CREDENTIALS");
      const expired = await whoami(ravi.token);
      expect(expired.status).toBe(401);
      expect(expired.body.error.code).toBe("TOKEN_INVALID");

      await ctx.api.patch(`/api/admin/users/${id}`).set(auth).send({ isActive: true }).expect(200);
      expect((await login(RAVI.email, RAVI.password)).status).toBe(200);
    });

    it("won't let you switch off your own account", async () => {
      await add().expect(201);
      const ravi = await actAs(RAVI);
      const refused = await ctx.api.patch(`/api/admin/users/${ravi.id}`).set(ravi.header).send({ isActive: false });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("CANNOT_DISABLE_SELF");
      expect((await AdminUser.findById(ravi.id))?.isActive).toBe(true);
      expect((await whoami(ravi.token)).status).toBe(200);
      // (and the same for the only user there is)
      expect((await ctx.api.patch(`/api/admin/users/${bossId}`).set(auth).send({ isActive: false })).status).toBe(409);
    });
  });

  describe("passwords", () => {
    it("a new password for someone else: it works, the old one doesn't, and their earlier logins end", async () => {
      const { id } = (await add().expect(201)).body.user;
      const onOtherDevice = oldLogin(id);
      expect((await whoami(onOtherDevice)).status).toBe(200);

      const done = await ctx.api.patch(`/api/admin/users/${id}`).set(auth).send({ password: "a-different-password-9" }).expect(200);
      expect(done.body).not.toHaveProperty("token"); // your own login is not replaced when you change someone else's password
      expect((await login(RAVI.email, RAVI.password)).status).toBe(401);
      const fresh = await login(RAVI.email, "a-different-password-9").expect(200);

      const ended = await whoami(onOtherDevice);
      expect(ended.status).toBe(401);
      expect(ended.body.error.code).toBe("TOKEN_INVALID");
      expect((await whoami(fresh.body.token)).status).toBe(200); // a login made right after the change works
      expect((await whoami(auth.Authorization.slice(7))).status).toBe(200); // and yours is untouched
    });

    it("your own new password: you get a fresh login so you stay in, and every earlier login ends", async () => {
      await add().expect(201);
      const ravi = await actAs(RAVI);
      const onOtherDevice = oldLogin(ravi.id);

      const done = await ctx.api.patch(`/api/admin/users/${ravi.id}`).set(ravi.header).send({ password: "ravis-own-new-password" }).expect(200);
      expect(done.body.admin).toMatchObject({ id: ravi.id, email: "ravi@example.com", name: "Ravi Kumar" });
      expect(typeof done.body.token).toBe("string");
      expect((await whoami(done.body.token)).status).toBe(200);
      expect((await whoami(onOtherDevice)).status).toBe(401);
      expect((await login(RAVI.email, RAVI.password)).status).toBe(401);
      expect((await login(RAVI.email, "ravis-own-new-password")).status).toBe(200);
    });

    it("changing only the name or the email does not end anyone's login", async () => {
      const { id } = (await add().expect(201)).body.user;
      const onOtherDevice = oldLogin(id);
      await ctx.api.patch(`/api/admin/users/${id}`).set(auth).send({ name: "Ravi Renamed" }).expect(200);
      expect((await whoami(onOtherDevice)).status).toBe(200);
    });

    it("editing your own name or email hands back what the top bar shows, without a new login", async () => {
      await add().expect(201);
      const ravi = await actAs(RAVI);
      const done = await ctx.api.patch(`/api/admin/users/${ravi.id}`).set(ravi.header).send({ name: "Ravi Senior", email: "ravi.senior@example.com" }).expect(200);
      expect(done.body.admin).toMatchObject({ name: "Ravi Senior", email: "ravi.senior@example.com" });
      expect(done.body).not.toHaveProperty("token");
      expect((await whoami(ravi.token)).body.admin).toMatchObject({ name: "Ravi Senior", email: "ravi.senior@example.com" });
    });
  });

  describe("deleting a user", () => {
    it("removes them: they can't log in, their login ends, and they leave the list", async () => {
      const { id } = (await add().expect(201)).body.user;
      const ravi = await actAs(RAVI);

      await ctx.api.delete(`/api/admin/users/${id}`).set(auth).expect(204);
      expect((await login(RAVI.email, RAVI.password)).status).toBe(401);
      expect((await whoami(ravi.token)).status).toBe(401);
      expect((await ctx.api.get("/api/admin/users").set(auth)).body.total).toBe(1);
      expect(await AdminUser.findById(id)).toBeNull();
    });

    it("answers 404 for a user that doesn't exist", async () => {
      expect((await ctx.api.delete("/api/admin/users/64b000000000000000000000").set(auth)).status).toBe(404);
      expect((await ctx.api.delete("/api/admin/users/not-an-id").set(auth)).status).toBe(404);
    });

    it("won't let you delete your own account, so the panel is never left with nobody who can log in", async () => {
      const refused = await ctx.api.delete(`/api/admin/users/${bossId}`).set(auth);
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("CANNOT_DELETE_SELF");
      expect(await AdminUser.findById(bossId)).not.toBeNull();
      expect((await whoami(auth.Authorization.slice(7))).status).toBe(200);
    });
  });
});
