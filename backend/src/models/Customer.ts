import { Schema, model, type InferSchemaType } from "mongoose";
import { savedAddressSchema } from "./schemas.js";

// A shopper with an account. An account is needed to place an order.
const customerSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    /**
     * The shopper's saved addresses (My Account → Address), in the order they were added; no types, just addresses.
     * Customers from before this list had one `addresses.shipping` and one `addresses.billing`: services/addressBook.ts
     * copies those in when the server starts. The old fields are left in the database, untouched, and no longer read.
     */
    addressBook: { type: [savedAddressSchema], default: [] },
    isActive: { type: Boolean, default: true },
    /** When they proved they own the email (by entering the code we mailed). */
    emailVerifiedAt: { type: Date },
    lastLoginAt: { type: Date },
    /**
     * "Forgot password" (services/passwordReset.ts). Only a hash of the link's token is kept, never the token
     * itself, so a copy of the database can't be used to reset anyone's password.
     */
    passwordResetHash: { type: String, select: false, index: true, sparse: true },
    passwordResetExpiresAt: { type: Date },
    /** When the last reset link was emailed, so one address can't be flooded with them. */
    passwordResetSentAt: { type: Date },
    /** Set when a password is reset: a login from before this moment stops working. */
    passwordChangedAt: { type: Date },
  },
  { timestamps: true },
);

export type CustomerRecord = InferSchemaType<typeof customerSchema>;
export const Customer = model("Customer", customerSchema);
