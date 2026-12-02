import { Schema, model, type InferSchemaType } from "mongoose";

// A return request sent from My Account → Orders (the "Return" button on a delivered order). Nothing is shown on
// the website: the shop owner reads them in the admin's Returns screen ("new" until marked as handled).
const returnRequestSchema = new Schema(
  {
    /** The number of the order it is about (the order always belongs to the shopper who sent this). */
    order: { type: Number, required: true, index: true },
    customer: { type: Schema.Types.ObjectId, ref: "Customer", index: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    /** What the shopper typed as the order reference (the form starts with the order number filled in); may be empty when they attached a receipt instead. */
    orderReference: { type: String, trim: true, default: "" },
    message: { type: String, required: true, trim: true },
    /**
     * A receipt or invoice the shopper attached (a PDF or a photo). The bytes live here, in the database, and are
     * left out of every query unless asked for: only the admin's "View file" reads them, so a receipt (it can carry
     * a name and an address) is never at a public web address.
     */
    attachment: {
      filename: { type: String },
      contentType: { type: String },
      size: { type: Number },
      data: { type: Buffer, select: false },
    },
    /** False until the admin has looked at it (opened the Returns screen): the red bell in the admin's top bar is the number that are still unseen. */
    isSeen: { type: Boolean, default: false },
    /** False until the admin marks it as handled (a separate step: a request can be seen and still waiting). */
    isHandled: { type: Boolean, default: false, index: true },
  },
  { timestamps: true },
);

export type ReturnRequestRecord = InferSchemaType<typeof returnRequestSchema>;
export const ReturnRequest = model("ReturnRequest", returnRequestSchema);
