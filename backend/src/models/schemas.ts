import { Schema } from "mongoose";

// A postal address, as stored on an order and in a customer's address book.
export const addressFields = {
  firstName: { type: String, required: true, trim: true },
  lastName: { type: String, required: true, trim: true },
  country: { type: String, required: true, default: "India" },
  line1: { type: String, required: true, trim: true },
  line2: { type: String, trim: true },
  city: { type: String, required: true, trim: true },
  state: { type: String, required: true, trim: true },
  pin: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
} as const;

/** The address copied onto an order: it never changes afterwards, so it needs no id. */
export const addressSchema = new Schema(addressFields, { _id: false });

/** An address a shopper keeps in My Account → Address: the same fields, plus an id so it can be edited or deleted. */
export const savedAddressSchema = new Schema(addressFields);
