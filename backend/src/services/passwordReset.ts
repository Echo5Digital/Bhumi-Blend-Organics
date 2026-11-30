import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { HttpError } from "../lib/httpError.js";
import { Customer } from "../models/Customer.js";

// "Forgot password" for shoppers:
//   startPasswordReset   → a one-time token for an account (the route emails it as a link)
//   finishPasswordReset  → the right token sets the new password
//
// The token is 256 random bits, so it can't be guessed; only its hash is stored. It works for an hour, once, and
// asking again replaces it. A new link can be asked for once a minute per account, so nobody can use this to flood
// someone's inbox. Setting a new password also logs out every device that was logged in before (passwordChangedAt,
// checked in middleware/auth.ts).

export const RESET_MINUTES = 60;
export const RESET_COOLDOWN_SECONDS = 60;

const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

/**
 * A fresh reset token for this email, or null when there is nothing to send: no such account, the account is
 * switched off, or a link went out less than a minute ago. (The caller treats all of these the same, so the
 * answer never tells anyone which emails have an account.)
 */
export async function startPasswordReset(email: string, now = new Date()) {
  const token = crypto.randomBytes(32).toString("base64url");
  const cooledDown = new Date(now.getTime() - RESET_COOLDOWN_SECONDS * 1000);
  // One step, so two requests at the same moment can't both get to send.
  const customer = await Customer.findOneAndUpdate(
    { email, isActive: true, $or: [{ passwordResetSentAt: null }, { passwordResetSentAt: { $lte: cooledDown } }] },
    {
      $set: {
        passwordResetHash: hashToken(token),
        passwordResetExpiresAt: new Date(now.getTime() + RESET_MINUTES * 60_000),
        passwordResetSentAt: now,
      },
    },
    { returnDocument: "after" },
  );
  return customer ? { customer, token } : null;
}

const invalidLink = () => HttpError.badRequest("This reset link is invalid or has expired. Please ask for a new one.", undefined, "RESET_INVALID");

/** Sets the new password if `token` is the account's live reset token, and uses the token up. */
export async function finishPasswordReset(token: string, newPassword: string, now = new Date()) {
  const live = { passwordResetHash: hashToken(token), passwordResetExpiresAt: { $gt: now }, isActive: true };
  // Look first, so a wrong token doesn't cost a password hash.
  if (!(await Customer.exists(live))) throw invalidLink();

  const passwordHash = await bcrypt.hash(newPassword, 12);
  // Claim the token and change the password in one step, so a second request with the same link can't also succeed.
  const customer = await Customer.findOneAndUpdate(
    live,
    { $set: { passwordHash, passwordChangedAt: now }, $unset: { passwordResetHash: "", passwordResetExpiresAt: "" } },
    { returnDocument: "after" },
  );
  if (!customer) throw invalidLink();
  return customer;
}
