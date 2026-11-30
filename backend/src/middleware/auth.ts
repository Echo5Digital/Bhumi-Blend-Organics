import type { Request, RequestHandler } from "express";
import jwt, { type SignOptions } from "jsonwebtoken";
import type { Env } from "../config/env.js";
import { HttpError } from "../lib/httpError.js";
import { AdminUser } from "../models/AdminUser.js";
import { Customer } from "../models/Customer.js";

// Logging in (admin panel or customer account) gives a signed token (JWT) that
// is sent as `Authorization: Bearer <token>`. The token only says "this is
// admin/customer <id>"; the user is looked up on every request, so switching
// someone off takes effect immediately. Admin and customer tokens carry a
// different `role`, so one can never be used on the other's routes.

type Role = "admin" | "customer";

function sign(secret: string, expiresIn: string, role: Role, id: string) {
  return jwt.sign({ role }, secret, { subject: id, expiresIn: expiresIn as SignOptions["expiresIn"] });
}

export const signAdminToken = (env: Pick<Env, "JWT_SECRET" | "JWT_EXPIRES_IN">, adminId: string) =>
  sign(env.JWT_SECRET, env.JWT_EXPIRES_IN, "admin", adminId);

export const signCustomerToken = (env: Pick<Env, "JWT_SECRET" | "CUSTOMER_JWT_EXPIRES_IN">, customerId: string) =>
  sign(env.JWT_SECRET, env.CUSTOMER_JWT_EXPIRES_IN, "customer", customerId);

const bearerToken = (req: Request) => {
  const header = req.headers.authorization ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
};

/** The user id inside a valid token for `role` (and when the token was issued, in seconds), or null (bad signature, expired, wrong role...). */
function tokenOf(secret: string, token: string, role: Role): { id: string; issuedAt: number } | null {
  try {
    const payload = jwt.verify(token, secret);
    if (typeof payload === "string" || payload.role !== role || !payload.sub) return null;
    return { id: payload.sub, issuedAt: payload.iat ?? 0 };
  } catch {
    return null;
  }
}

const sessionExpired = () => HttpError.unauthorized("Your session has expired. Please log in again.", "TOKEN_INVALID");

export function requireAdmin(env: Pick<Env, "JWT_SECRET">): RequestHandler {
  return async (req, res, next) => {
    const token = bearerToken(req);
    if (!token) throw HttpError.unauthorized("Please log in.");

    const login = tokenOf(env.JWT_SECRET, token, "admin");
    const admin = login ? await AdminUser.findById(login.id) : null;
    if (!login || !admin || !admin.isActive) throw sessionExpired();
    // A login from before the password was changed (Users screen) no longer counts. Compared in whole seconds,
    // as the token's issue time is, so a login made right after the change is never turned away.
    if (admin.passwordChangedAt && login.issuedAt < Math.floor(admin.passwordChangedAt.getTime() / 1000)) throw sessionExpired();

    res.locals.admin = { id: String(admin._id), email: admin.email, name: admin.name };
    next();
  };
}

/** Routes for a logged-in shopper: puts the customer's id in `res.locals.customerId`. */
export function requireCustomer(env: Pick<Env, "JWT_SECRET">): RequestHandler {
  return async (req, res, next) => {
    const token = bearerToken(req);
    if (!token) throw HttpError.unauthorized("Please log in.");

    const login = tokenOf(env.JWT_SECRET, token, "customer");
    const customer = login ? await Customer.findById(login.id).select("_id isActive passwordChangedAt") : null;
    if (!login || !customer || !customer.isActive) throw sessionExpired();
    // A login from before the password was reset (by "Forgot password") no longer counts. Compared in whole
    // seconds, as the token's issue time is, so a login made right after the reset is never turned away.
    if (customer.passwordChangedAt && login.issuedAt < Math.floor(customer.passwordChangedAt.getTime() / 1000)) throw sessionExpired();

    res.locals.customerId = String(customer._id);
    next();
  };
}
