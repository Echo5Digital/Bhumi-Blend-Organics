import bcrypt from "bcryptjs";
import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import type { Env } from "../../config/env.js";
import { HttpError } from "../../lib/httpError.js";
import { emailSchema, parse } from "../../lib/validation.js";
import { signAdminToken } from "../../middleware/auth.js";
import { AdminUser } from "../../models/AdminUser.js";

// The admin's "Users" screen: the people who can log in to the admin panel. Each has a name, an email address
// (the ID they log in with) and a password. They can be added, renamed, given a new password, switched off
// (they can't log in, and any login they have stops working at once) and deleted.
//
// Everyone here can do everything in the admin, including managing users: there are no roles yet.
//
// Two safeguards: you can't switch off or delete your own account (so the panel can never be left with nobody
// who can log in), and changing someone's password logs them out everywhere (an own password change hands
// back a fresh login, so you stay in).

// (the same minimum as a shopper's password; the create-admin command asks for 10)
const MIN_PASSWORD = 8;
const name = z.string().trim().min(1, "Please enter a name.").max(80);
// 72 is bcrypt's limit: anything longer is silently ignored by the hash.
const password = z.string().min(MIN_PASSWORD, `Use at least ${MIN_PASSWORD} characters.`).max(72, "Use 72 characters at most.");
const email = z.string().trim().pipe(emailSchema);

const createSchema = z.object({ name, email, password });
const updateSchema = z
  .object({ name, email, password, isActive: z.boolean() })
  .partial()
  .refine((data) => Object.keys(data).length > 0, "Send at least one field to change.");

const emailTaken = () => new HttpError(409, "EMAIL_TAKEN", "A user with this email address already exists.", [{ path: "email", message: "Already in use by another user." }]);
const notFound = () => HttpError.notFound("User not found.", "USER_NOT_FOUND");
const isDuplicateKey = (error: unknown) => (error as { code?: number }).code === 11000;

type UserView = { _id: unknown; name: string; email: string; role?: string | null; isActive: boolean; lastLoginAt?: Date | null; createdAt?: Date };
const view = (user: UserView, myId: string) => ({
  id: String(user._id),
  name: user.name,
  email: user.email,
  role: user.role ?? "admin",
  isActive: user.isActive,
  lastLoginAt: user.lastLoginAt ?? undefined,
  createdAt: user.createdAt,
  isYou: String(user._id) === myId,
});

export function adminUserRoutes(env: Env): Router {
  const router = Router();
  const me = (locals: Record<string, unknown>) => locals.admin as { id: string; email: string; name: string };

  // Oldest first, so the account that was there from the start stays at the top.
  router.get("/", async (_req, res) => {
    const myId = me(res.locals).id;
    const users = await AdminUser.find().sort({ createdAt: 1 }).lean();
    res.json({ items: users.map((user) => view(user, myId)), total: users.length });
  });

  router.post("/", async (req, res) => {
    const data = parse(createSchema, req.body);
    if (await AdminUser.exists({ email: data.email })) throw emailTaken();
    try {
      const user = await AdminUser.create({ name: data.name, email: data.email, passwordHash: await bcrypt.hash(data.password, 12) });
      res.status(201).json({ user: view(user.toObject(), me(res.locals).id) });
    } catch (error) {
      if (isDuplicateKey(error)) throw emailTaken();
      throw error;
    }
  });

  router.patch("/:id", async (req, res) => {
    const myself = me(res.locals);
    if (!mongoose.isValidObjectId(req.params.id)) throw notFound();
    const data = parse(updateSchema, req.body);
    const user = await AdminUser.findById(req.params.id).select("+passwordHash");
    if (!user) throw notFound();
    const isYou = String(user._id) === myself.id;

    if (isYou && data.isActive === false) throw HttpError.conflict("You can't switch off your own account.", "CANNOT_DISABLE_SELF");
    if (data.email !== undefined && data.email !== user.email && (await AdminUser.exists({ email: data.email, _id: { $ne: user._id } }))) throw emailTaken();

    if (data.name !== undefined) user.name = data.name;
    if (data.email !== undefined) user.email = data.email;
    if (data.isActive !== undefined) user.isActive = data.isActive;
    if (data.password !== undefined) {
      user.passwordHash = await bcrypt.hash(data.password, 12);
      user.passwordChangedAt = new Date();
    }
    try {
      await user.save();
    } catch (error) {
      if (isDuplicateKey(error)) throw emailTaken();
      throw error;
    }

    res.json({
      user: view(user.toObject(), myself.id),
      // Editing your own account: the details the panel shows in its top bar, and (after a new password, which
      // ends every earlier login) a fresh login so you are not thrown out of the screen you are using.
      ...(isYou && { admin: { id: String(user._id), email: user.email, name: user.name } }),
      ...(isYou && data.password !== undefined && { token: signAdminToken(env, String(user._id)) }),
    });
  });

  router.delete("/:id", async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) throw notFound();
    if (req.params.id === me(res.locals).id) throw HttpError.conflict("You can't delete your own account.", "CANNOT_DELETE_SELF");
    const deleted = await AdminUser.findByIdAndDelete(req.params.id);
    if (!deleted) throw notFound();
    res.status(204).end();
  });

  return router;
}
