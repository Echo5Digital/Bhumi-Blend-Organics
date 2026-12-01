import { Schema, model, type InferSchemaType } from "mongoose";

// The shop's own settings, edited in the admin (Settings → General). One row
// only; `getSettings()` fills in defaults so the rest of the code never has to
// handle "not saved yet".
const settingSchema = new Schema(
  {
    _id: { type: String, default: "general" },
    storeName: { type: String, trim: true, default: "Bhumi Blend Organics" },
    /** Where the business is (shown to the admin; used later for tax / shipping). */
    address: {
      line1: { type: String, trim: true, default: "" },
      line2: { type: String, trim: true, default: "" },
      city: { type: String, trim: true, default: "" },
      state: { type: String, trim: true, default: "" },
      pin: { type: String, trim: true, default: "" },
      country: { type: String, trim: true, default: "India" },
    },
    contactEmail: { type: String, trim: true, default: "" },
    contactPhone: { type: String, trim: true, default: "" },
    /** When off, coupon codes are refused at checkout. */
    couponsEnabled: { type: Boolean, default: true },
    /** A product with this many left (or fewer) counts as "low in stock". */
    lowStockThreshold: { type: Number, min: 0, default: 2 },
    /**
     * Settings → Emails → New order (see services/newOrderEmail.ts). Deliberately NOT part of
     * `getSettings()`: the shop's public settings must never carry the owner's email addresses.
     */
    newOrderEmail: {
      enabled: { type: Boolean },
      /** Comma-separated; blank means "use ORDER_NOTIFY_EMAILS". */
      recipients: { type: String, trim: true },
      subject: { type: String, trim: true },
      heading: { type: String, trim: true },
      additionalContent: { type: String, trim: true },
      /** "html" (the designed email) or "plain" (text only). Called `format` because a nested `type` key confuses Mongoose. */
      format: { type: String, enum: ["html", "plain"] },
    },
    /** Settings → Emails → Order received (services/customerOrderEmail.ts): the email the shopper gets. No recipients: it goes to them. */
    customerOrderEmail: {
      enabled: { type: Boolean },
      subject: { type: String, trim: true },
      heading: { type: String, trim: true },
      additionalContent: { type: String, trim: true },
      format: { type: String, enum: ["html", "plain"] },
    },
    /** Settings → Emails → Failed order (services/failedOrderEmail.ts): the email the shopper gets when their payment fails. No recipients: it goes to them. */
    failedOrderEmail: {
      enabled: { type: Boolean },
      subject: { type: String, trim: true },
      heading: { type: String, trim: true },
      additionalContent: { type: String, trim: true },
      format: { type: String, enum: ["html", "plain"] },
    },
    /** Settings → Emails → Order shipped (services/shippedOrderEmail.ts): the email the shopper gets when the order is marked Shipped. No recipients: it goes to them. */
    shippedOrderEmail: {
      enabled: { type: Boolean },
      subject: { type: String, trim: true },
      heading: { type: String, trim: true },
      additionalContent: { type: String, trim: true },
      format: { type: String, enum: ["html", "plain"] },
    },
    /** Settings → Emails → Order delivered (services/deliveredOrderEmail.ts): the email the shopper gets when the order is marked Delivered. No recipients: it goes to them. */
    deliveredOrderEmail: {
      enabled: { type: Boolean },
      subject: { type: String, trim: true },
      heading: { type: String, trim: true },
      additionalContent: { type: String, trim: true },
      format: { type: String, enum: ["html", "plain"] },
    },
    /** Settings → Emails → Reset password (services/resetPasswordEmail.ts): the email with the "choose a new password" link. No recipients, and no `enabled`: it is always on. */
    resetPasswordEmail: {
      subject: { type: String, trim: true },
      heading: { type: String, trim: true },
      additionalContent: { type: String, trim: true },
      format: { type: String, enum: ["html", "plain"] },
    },
    /** Settings → Emails → New account (services/welcomeEmail.ts): the welcome email a new customer gets. No recipients: it goes to them. */
    welcomeEmail: {
      enabled: { type: Boolean },
      subject: { type: String, trim: true },
      heading: { type: String, trim: true },
      additionalContent: { type: String, trim: true },
      format: { type: String, enum: ["html", "plain"] },
    },
  },
  { timestamps: true },
);

export type SettingRecord = InferSchemaType<typeof settingSchema>;
export const Setting = model("Setting", settingSchema);

export type Settings = {
  storeName: string;
  address: { line1: string; line2: string; city: string; state: string; pin: string; country: string };
  contactEmail: string;
  contactPhone: string;
  couponsEnabled: boolean;
  lowStockThreshold: number;
};

export const DEFAULT_SETTINGS: Settings = {
  storeName: "Bhumi Blend Organics",
  address: { line1: "", line2: "", city: "", state: "", pin: "", country: "India" },
  contactEmail: "",
  contactPhone: "",
  couponsEnabled: true,
  lowStockThreshold: 2,
};

/** The saved settings, with the default for anything never saved. */
export async function getSettings(): Promise<Settings> {
  const saved = await Setting.findById("general").lean();
  const d = DEFAULT_SETTINGS;
  return {
    storeName: saved?.storeName ?? d.storeName,
    address: {
      line1: saved?.address?.line1 ?? d.address.line1,
      line2: saved?.address?.line2 ?? d.address.line2,
      city: saved?.address?.city ?? d.address.city,
      state: saved?.address?.state ?? d.address.state,
      pin: saved?.address?.pin ?? d.address.pin,
      country: saved?.address?.country ?? d.address.country,
    },
    contactEmail: saved?.contactEmail ?? d.contactEmail,
    contactPhone: saved?.contactPhone ?? d.contactPhone,
    couponsEnabled: saved?.couponsEnabled ?? d.couponsEnabled,
    lowStockThreshold: saved?.lowStockThreshold ?? d.lowStockThreshold,
  };
}
